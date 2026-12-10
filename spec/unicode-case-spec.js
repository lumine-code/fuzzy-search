"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { Matcher } = require("../lib/main");

function createMatcher(candidates, options) {
  return new Matcher(
    candidates.map((_, id) => id),
    candidates,
    options,
  );
}

function values(results) {
  return results.map((result) => result.value).sort();
}

describe("Unicode case matching", () => {
  for (const algorithm of ["command-t", "fuzzaldrin"]) {
    describe(algorithm, () => {
      const options = { algorithm, recordMatchIndexes: true };

      for (const [label, upper, lower] of [
        ["Polish letters", "ŻÓŁĆ", "żółć"],
        ["Czech letters", "PŘÍLIŠ", "příliš"],
        ["accented Latin letters", "CAFÉ", "café"],
        ["Greek letters", "ΑΒΓ", "αβγ"],
        ["Cyrillic letters", "БОР", "бор"],
        ["Deseret letters", "\u{10400}\u{10401}", "\u{10428}\u{10429}"],
        ["capital sharp S", "ẞ", "ß"],
      ]) {
        it(`matches either case of ${label} and preserves the original values`, () => {
          const matcher = createMatcher([upper, lower]);
          for (const query of [upper, lower]) {
            const results = matcher.match(query, options);
            assert.deepEqual(values(results), [upper, lower].sort(), query);
            for (const result of results) {
              assert.deepEqual(
                result.matchIndexes,
                Array.from({ length: result.value.length }, (_, index) => index),
                `${result.value} / ${query}`,
              );
              assert.ok(result.score > 0);
              assert.ok(result.score <= 1);
            }
          }
        });
      }

      it("matches all Greek sigma forms without changing the returned text", () => {
        const candidates = ["Σ", "σ", "ς"];
        const matcher = createMatcher(candidates);
        for (const query of candidates) {
          const results = matcher.match(query, options);
          assert.deepEqual(values(results), [...candidates].sort(), query);
          for (const result of results) assert.deepEqual(result.matchIndexes, [0]);
        }
      });

      for (const [value, query, indexes] of [
        ["🙂ŻÓŁĆ.txt", "żółć", [2, 3, 4, 5]],
        ["🙂Kb.txt", "kb", [2, 3]],
        ["🙂kb.txt", "Kb", [2, 3]],
        ["🙂ſb.txt", "sb", [2, 3]],
        ["🙂sb.txt", "ſb", [2, 3]],
        ["🙂\u{10400}b.txt", "\u{10428}b", [2, 3, 4]],
        ["🙂\u{10428}b.txt", "\u{10400}b", [2, 3, 4]],
      ]) {
        it(`maps ${query} back to UTF-16 indexes in ${value}`, () => {
          const matcher = createMatcher([value]);
          const results = matcher.match(query, options);
          assert.equal(results.length, 1);
          if (results.length === 0) return;
          assert.equal(results[0].value, value);
          assert.deepEqual(results[0].matchIndexes, indexes);
          assert.equal(results[0].score, matcher.match(query, { algorithm })[0].score);
        });
      }

      it("keeps accented and accentless letters distinct by default", () => {
        const matcher = createMatcher(["ŻÓŁĆ", "żółć", "ZOLC", "zolc"]);
        assert.deepEqual(values(matcher.match("żółć", options)), ["ŻÓŁĆ", "żółć"].sort());
        assert.deepEqual(values(matcher.match("zolc", options)), ["ZOLC", "zolc"].sort());
      });

      it("does not apply full or Turkic case folding by default", () => {
        for (const [value, query] of [
          ["ß", "ss"],
          ["ss", "ß"],
          ["İ", "i"],
          ["i", "İ"],
          ["İ", "i\u0307"],
          ["i\u0307", "İ"],
        ]) {
          assert.deepEqual(createMatcher([value]).match(query, options), [], `${value} / ${query}`);
        }
      });

      it("requires separate Unicode characters for repeated query letters", () => {
        for (const [candidates, query, expected] of [
          [["éabc", "Éabc", "ééabc"], "éé", "ééabc"],
          [["σabc", "Σabc", "σσabc"], "σσ", "σσabc"],
        ]) {
          const results = createMatcher(candidates).match(query, options);
          assert.deepEqual(values(results), [expected], query);
          if (results.length === 1) assert.deepEqual(results[0].matchIndexes, [0, 1]);
        }
      });

      it("does not combine unrelated UTF-8 bytes into a Unicode character match", () => {
        assert.deepEqual(createMatcher(["Ã©"]).match("é", options), []);
      });

      it("retains explicit diacritic folding and its original highlight mapping", () => {
        const matcher = createMatcher(["ŻÓŁĆ", "Straße"], { ignoreDiacritics: true });
        const polish = matcher.match("zolc", options);
        assert.deepEqual(values(polish), ["ŻÓŁĆ"]);
        if (polish.length > 0) assert.deepEqual(polish[0].matchIndexes, [0, 1, 2, 3]);
        const german = matcher.match("strasse", options);
        assert.deepEqual(values(german), ["Straße"]);
        if (german.length > 0) assert.deepEqual(german[0].matchIndexes, [0, 1, 2, 3, 4, 4, 5]);
      });

      it("maps mixed astral and expanded Latin folds back to UTF-16 offsets", () => {
        const value = "ČESKÝ/𐐀ŽÓŁĆß.txt";
        const strict = createMatcher([value]);
        const folded = createMatcher([value], { ignoreDiacritics: true });
        const strictQuery = "𐐨žółćß";
        const foldedQuery = "𐐨zolcss";

        assert.deepEqual(
          strict.match(strictQuery, options)[0].matchIndexes,
          [6, 7, 8, 9, 10, 11, 12],
        );
        assert.deepEqual(strict.match(foldedQuery, options), []);
        assert.deepEqual(
          folded.match(foldedQuery, options)[0].matchIndexes,
          [6, 7, 8, 9, 10, 11, 12, 12],
        );
      });

      it("maps a Unicode case fold after an expanding diacritic fold to the original value", () => {
        const results = createMatcher(["ßk"], { ignoreDiacritics: true }).match("K", options);
        assert.deepEqual(values(results), ["ßk"]);
        if (results.length === 1) assert.deepEqual(results[0].matchIndexes, [1]);
      });

      it("extends queries and refreshes mixed ASCII and Unicode candidates", () => {
        const matcher = createMatcher(["Żaba", "żak", "żółw", "zebra", "prefix/Żagiel"]);
        assert.deepEqual(
          values(matcher.match("ż", options)),
          ["Żaba", "żak", "żółw", "prefix/Żagiel"].sort(),
        );
        assert.deepEqual(
          values(matcher.match("ża", options)),
          ["Żaba", "żak", "prefix/Żagiel"].sort(),
        );
        matcher.addCandidates([5], ["Żar"]);
        assert.deepEqual(values(matcher.match("żar", options)), ["Żar"]);
        matcher.removeCandidates([5]);
        assert.deepEqual(matcher.match("żar", options), []);
        matcher.setCandidates([10, 11], ["Γάμμα", "gamma"]);
        assert.deepEqual(values(matcher.match("γ", options)), ["Γάμμα"]);
        matcher.addCandidates([12], ["ΓΙΑ"]);
        assert.deepEqual(values(matcher.match("γι", options)), ["ΓΙΑ"]);
      });

      it("keeps Unicode and ASCII case equivalents reachable in a mixed candidate set", () => {
        const candidates = ["ascii", "żaba", "kb", "sb", "Kb", "ſb", "σabc", "ςabc"];
        candidates.push(...Array.from({ length: 100 }, (_, index) => `unrelated-${index}`));
        const matcher = createMatcher(candidates);
        assert.deepEqual(values(matcher.match("ż", options)), ["żaba"]);
        assert.deepEqual(values(matcher.match("Ż", options)), ["żaba"]);
        assert.deepEqual(values(matcher.match("Kb", options)), ["kb", "Kb"].sort());
        assert.deepEqual(values(matcher.match("ſb", options)), ["sb", "ſb"].sort());
        for (const query of ["σ", "ς"]) {
          assert.deepEqual(values(matcher.match(query, options)), ["σabc", "ςabc"].sort(), query);
        }
      });

      it("accepts legacy thread counts without changing Unicode results", () => {
        // This size also exercises the worker threshold in the native reference.
        const candidates = Array.from({ length: 10004 }, (_, index) => `unrelated-${index}`);
        const expectedIds = [0, 3000, 7000, 10003];
        for (const [offset, id] of expectedIds.entries()) {
          candidates[id] = ["ŻĄ-one", "żą-two", "Żą-three", "żĄ-four"][offset];
        }
        const matcher = createMatcher(candidates);
        const serial = matcher.match("żą", { ...options, numThreads: 1 });
        const parallel = matcher.match("żą", { ...options, numThreads: 4 });
        const byId = (results) => [...results].sort((left, right) => left.id - right.id);
        assert.deepEqual(
          serial.map((result) => result.id).sort((left, right) => left - right),
          expectedIds,
        );
        assert.deepEqual(byId(parallel), byId(serial));
        for (const result of parallel) {
          assert.equal(result.value, candidates[result.id]);
          assert.deepEqual(result.matchIndexes, [0, 1]);
        }
      });
    });
  }

  describe("command-t case options", () => {
    it("keeps explicit case-sensitive matching sensitive to Unicode case", () => {
      const matcher = createMatcher(["Żaba", "żaba"]);
      const options = { algorithm: "command-t", caseSensitive: true };
      assert.deepEqual(values(matcher.match("Ża", options)), ["Żaba"]);
      assert.deepEqual(values(matcher.match("ża", options)), ["żaba"]);
    });

    it("keeps Unicode aliases distinct from ASCII in case-sensitive matching", () => {
      const matcher = createMatcher(["kb", "Kb", "sb", "ſb"]);
      for (const query of ["Kb", "kb", "ſb", "sb"]) {
        assert.deepEqual(values(matcher.match(query, { caseSensitive: true })), [query], query);
      }
    });

    it("rescans rejected candidates when case sensitivity changes on an extended query", () => {
      const matcher = createMatcher(["Żaba", "żaba"]);
      assert.deepEqual(values(matcher.match("ża", { caseSensitive: true })), ["żaba"]);
      assert.deepEqual(
        values(matcher.match("żab", { caseSensitive: false })),
        ["Żaba", "żaba"].sort(),
      );
      assert.deepEqual(values(matcher.match("żaba", { caseSensitive: true })), ["żaba"]);
      assert.deepEqual(
        values(matcher.match("żaba", { caseSensitive: false })),
        ["Żaba", "żaba"].sort(),
      );
    });

    it("uses Unicode uppercase in smartCase while preserving its soft ranking semantics", () => {
      // The only uppercase query letter is non-ASCII, so ASCII-only detection
      // cannot accidentally activate smartCase for this regression.
      const matcher = createMatcher(["żab", "Żab"]);
      const results = matcher.match("Żab", { smartCase: true, recordMatchIndexes: true });
      assert.deepEqual(
        results.map((result) => result.value),
        ["Żab", "żab"],
      );
      if (results.length !== 2) return;
      assert.ok(results[0].score > results[1].score);
      assert.ok(results[1].score > 0);
      assert.deepEqual(results[0].matchIndexes, [0, 1, 2]);
      assert.deepEqual(results[1].matchIndexes, [0, 1, 2]);
    });

    it("does not activate smartCase for a lowercase Unicode query", () => {
      const matcher = createMatcher(["żab", "ŻAB"]);
      const results = matcher.match("żab", { smartCase: true });
      assert.deepEqual(values(results), ["ŻAB", "żab"].sort());
      if (results.length === 2) assert.equal(results[0].score, results[1].score);
    });

    it("uses original Cherokee case for smartCase despite its uppercase fold", () => {
      const matcher = createMatcher(["Ꭰx", "ꭰx"]);
      const upper = matcher.match("Ꭰx", { smartCase: true });
      assert.deepEqual(
        upper.map((result) => result.value),
        ["Ꭰx", "ꭰx"],
      );
      if (upper.length === 2) assert.ok(upper[0].score > upper[1].score);
      const lower = matcher.match("ꭰx", { smartCase: true });
      assert.deepEqual(values(lower), ["Ꭰx", "ꭰx"].sort());
      if (lower.length === 2) assert.equal(lower[0].score, lower[1].score);
    });

    it("keeps explicit caseSensitive stronger than smartCase", () => {
      const matcher = createMatcher(["żab", "ŻAB"]);
      assert.deepEqual(values(matcher.match("ŻAB", { smartCase: true, caseSensitive: true })), [
        "ŻAB",
      ]);
    });
  });

  it("keeps fuzzaldrin case-insensitive when command-t case options are passed", () => {
    const matcher = createMatcher(["żab", "ŻAB"]);
    const results = matcher.match("żab", {
      algorithm: "fuzzaldrin",
      caseSensitive: true,
      smartCase: true,
    });
    assert.deepEqual(values(results), ["ŻAB", "żab"].sort());
  });
});

describe("core subsequence guard", () => {
  for (const algorithm of ["command-t", "fuzzaldrin"]) {
    it(`consumes repeated ASCII query letters once with ${algorithm}`, () => {
      const results = createMatcher(["aab", "aaa", "aaab", "baaa"]).match("aaa", {
        algorithm,
        recordMatchIndexes: true,
      });
      assert.deepEqual(values(results), ["aaa", "aaab", "baaa"]);
      for (const result of results) {
        assert.deepEqual(result.matchIndexes, result.value === "baaa" ? [1, 2, 3] : [0, 1, 2]);
      }
    });

    it(`preserves query order between repeated letters with ${algorithm}`, () => {
      const results = createMatcher(["aabb", "abab"]).match("abab", {
        algorithm,
        recordMatchIndexes: true,
      });
      assert.deepEqual(values(results), ["abab"]);
      if (results.length === 1) assert.deepEqual(results[0].matchIndexes, [0, 1, 2, 3]);
    });
  }

  it("keeps fuzzaldrin query separators optional without reusing core letters", () => {
    const results = createMatcher(["aab", "aaa", "aaab", "baaa"]).match("a-a-a", {
      algorithm: "fuzzaldrin",
      recordMatchIndexes: true,
    });
    assert.deepEqual(values(results), ["aaa", "aaab", "baaa"]);
    for (const result of results) {
      assert.deepEqual(result.matchIndexes, result.value === "baaa" ? [1, 2, 3] : [0, 1, 2]);
    }
  });
});
