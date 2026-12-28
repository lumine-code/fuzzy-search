const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { Matcher } = require("../lib/main");
const { prepare } = require("../lib/text");
const fuzzaldrin = require("../lib/fuzzaldrin");

const matcher = (values, options) =>
  new Matcher(
    values.map((_, i) => i),
    values,
    options,
  );
const fresh = (values, query, options, constructor) =>
  matcher(values, constructor).match(query, options);
const prepareQuery = (value) => {
  const text = prepare(value);
  text.codes = Uint32Array.from(text.codes, (c) => c.charCodeAt(0));
  text.folded = Uint32Array.from(text.folded, (c) => c.charCodeAt(0));
  return text;
};

describe("Command-T refinement after case edits", () => {
  it("does not reuse an underflowed smart-case score after relaxing the prefix", () => {
    const values = ["a".repeat(22) + "b"];
    const options = { algorithm: "command-t", smartCase: true, recordMatchIndexes: true };
    const m = matcher(values);
    assert.deepEqual(m.match("A".repeat(22), options), []);
    const expected = fresh(values, values[0], options);
    assert.equal(expected.length, 1);
    assert.equal(expected[0].score, 1);
    assert.deepEqual(m.match(values[0], options), expected);
  });

  it("checks original case even when diacritic preparation folds query characters", () => {
    const values = ["K".repeat(22) + "b"];
    const constructor = { ignoreDiacritics: true };
    const options = { algorithm: "command-t", smartCase: true, recordMatchIndexes: true };
    const m = matcher(values, constructor);
    assert.deepEqual(m.match("K".repeat(22), options), []);
    const query = "k".repeat(22) + "b";
    const expected = fresh(values, query, options, constructor);
    assert.equal(expected.length, 1);
    assert.equal(expected[0].score, 1);
    assert.deepEqual(m.match(query, options), expected);
  });
});

describe("Incremental Fuzzaldrin eligibility", () => {
  it("only materializes path strings when Fuzzaldrin needs them", () => {
    const values = ["C:/PrOjeKt\\src\\Straße.js", "C:\\other\\miss.txt"];
    const m = matcher(values, { ignoreDiacritics: true });
    const [hit, miss] = m.candidates.map((candidate) => candidate.text);
    const options = { algorithm: "fuzzaldrin", recordMatchIndexes: true };
    const command = { algorithm: "command-t", recordMatchIndexes: true };
    const before = m.match("src\\str", command);
    assert.equal(before.length, 1);
    m.match("str", { ...options, usePathScoring: false });
    assert.equal(hit.basename, null);
    assert.equal(hit.normalizedPath, null);

    m.match("str", options);
    assert.equal(hit.basename, "Strasse.js");
    assert.equal(hit.normalizedPath, null);
    const forward = m.match("src/str", options);
    assert.equal(hit.normalizedPath, "c:/projekt/src/strasse.js");
    assert.equal(hit.folded, "c:/projekt\\src\\strasse.js");
    assert.deepEqual(m.match("src\\str", options), forward);
    assert.equal(miss.normalizedPath, null);
    assert.equal(miss.basename, null);
    m.clearCache();
    assert.deepEqual(m.match("src\\str", command), before);
  });

  it("keeps literal matches and offsets across separator styles and text representations", () => {
    const values = ["src\\Straße.js", "src/Straße.js", "src\\北/🙂.js", "src/北\\🙂.js"];
    const m = matcher(values, { ignoreDiacritics: true });
    const options = { algorithm: "fuzzaldrin", recordMatchIndexes: true };
    for (const [query, expected] of [
      ["src/strasse", [0, 1]],
      ["src/北/🙂", [2, 3]],
    ]) {
      const forward = m.match(query, options);
      assert.deepEqual(
        forward.map((row) => row.id),
        expected,
      );
      assert.deepEqual(m.match(query.replaceAll("/", "\\"), options), forward);
      assert.deepEqual(forward[0].matchIndexes, forward[1].matchIndexes);
    }
    for (const { text } of m.candidates) assert.equal(text.normalizedPath, null);
  });

  it("uses both spellings of a mixed query without copying uniform paths", () => {
    const m = matcher(["src/lib/data.js", "src\\lib\\data.js", "src/lib\\data.js"]);
    const options = { algorithm: "fuzzaldrin", recordMatchIndexes: true };
    const results = m.match("src\\lib/data", options);
    assert.deepEqual(
      results.map(({ id }) => id),
      [0, 1, 2],
    );
    for (const row of results) {
      assert.equal(row.score, results[0].score);
      assert.deepEqual(row.matchIndexes, results[0].matchIndexes);
    }
    assert.deepEqual(
      m.candidates.map(({ text }) => text.normalizedPath),
      [null, null, "src/lib/data.js"],
    );
  });

  it("bounds retained state when score modifiers throw", () => {
    const m = matcher(Array.from({ length: 100000 }, (_, i) => `a${i}`));
    for (const query of ["a", "a-", "a_", "a:", "a/", "a\\", "a--", "a__", "a//"]) {
      assert.throws(
        () =>
          m.match(query, {
            algorithm: "fuzzaldrin",
            scoreModifier() {
              throw new Error("modifier");
            },
          }),
        (error) => error instanceof Error && error.message === "modifier",
      );
      const bytes = [...m.jobs.values()].reduce(
        (sum, job) =>
          sum +
          (job.raw?.byteLength || 0) +
          (job.endpoints?.byteLength || 0) +
          (job.eligible?.byteLength || 0) +
          (job.order?.byteLength || 0),
        0,
      );
      assert.ok(bytes <= 8 * 1024 * 1024);
    }
    assert.deepEqual(m.matchIds("a", { algorithm: "fuzzaldrin", maxResults: 1 }), [0]);
  });
  it("extends the earliest feasible subsequence, never the preferred alignment", () => {
    const text = prepare("xaxb/ab");
    const before = fuzzaldrin(prepareQuery("ab"), {});
    const after = fuzzaldrin(prepareQuery("aba"), {});
    // Preferred basename alignment ends at the end of the string, but an
    // earlier, lower-scoring prefix can still consume the appended a.
    assert.equal(before.endIndex(text), 4);
    assert.equal(after.endIndex(text, 2, 4), 6);
    const m = matcher(["xaxb/ab"]);
    m.match("ab", { algorithm: "fuzzaldrin" });
    assert.deepEqual(m.matchIds("aba", { algorithm: "fuzzaldrin" }), [0]);
  });
  it("does not use eligibility bounds to clip Fuzzaldrin's scoring matrix", () => {
    // Fuzzaldrin permits partial alignments in scoring after its independent
    // full-subsequence eligibility guard. Its early c can contribute to bc's
    // score even though the earliest complete bc subsequence ends at index 4.
    const values = ["cbxc"];
    const m = matcher(values),
      options = { algorithm: "fuzzaldrin", recordMatchIndexes: true };
    m.match("b", options);
    assert.deepEqual(m.match("bc", options), fresh(values, "bc", options));
  });

  it("keeps ASCII kernels identical to the generic scalar recurrence around precision limits", () => {
    for (const length of [2, 3, 4, 16, 31, 32, 33, 64, 128]) {
      const query = "abc".repeat(Math.ceil(length / 3)).slice(0, length);
      const value =
        "z" +
        Array.from(query, (c, i) => c + (i % 2 ? "xy" : "wx")).join("") +
        "/x" +
        Array.from(query, (c, i) => c + (i % 3 ? "-" : "pq")).join("");
      const ascii = prepare(value);
      const generic = {
        ...ascii,
        codes: Uint32Array.from(ascii.codes, (c) => c.charCodeAt(0)),
        folded: Uint32Array.from(ascii.folded, (c) => c.charCodeAt(0)),
      };
      for (const usePathScoring of [false, true]) {
        const fast = fuzzaldrin(prepareQuery(query), { usePathScoring });
        const reference = fuzzaldrin(prepareQuery(query), { usePathScoring });
        assert.equal(fast.score(ascii), reference.score(generic), `${length}/${usePathScoring}`);
        assert.deepEqual(fast.indexes(ascii), reference.indexes(generic));
      }
    }
  });

  it("agrees with exhaustive subsequence enumeration for small strings", () => {
    const alphabet = ["a", "b", "_"];
    const strings = [""];
    let level = [""];
    for (let length = 1; length <= 5; length++) {
      level = level.flatMap((s) => alphabet.map((c) => s + c));
      strings.push(...level);
    }
    const end = (text, core) => {
      if (!text.length) return -1;
      let best = Infinity;
      function visit(q, start) {
        if (q === core.length) {
          best = Math.min(best, start);
          return;
        }
        for (let i = start; i < text.length; i++) if (text[i] === core[q]) visit(q + 1, i + 1);
      }
      visit(0, 0);
      return best === Infinity ? -1 : best;
    };
    for (const query of ["", "a", "b", "ab", "a-b", "_a_", "a_a", "b-a-b"]) {
      const old = fuzzaldrin(prepareQuery(query), {});
      for (const suffix of ["a", "b", "_", "/a"]) {
        const next = fuzzaldrin(prepareQuery(query + suffix), {});
        const required = Array.from(next.core, (c) => String.fromCodePoint(c));
        for (const value of strings) {
          const text = prepare(value);
          const prior = old.endIndex(text);
          const incremental = prior < 0 ? -1 : next.endIndex(text, old.core.length, prior);
          assert.equal(incremental, end(value, required), `${value}/${query}+${suffix}`);
        }
      }
    }
  });

  it("preserves full scores, ordering and highlights through edits and mutations", () => {
    let values = ["xaxb/ab", "a_b", "abAB", "Straße🙂", "Żółć", "Kb", "ſb", "src/a-b.js", ""];
    for (const ignoreDiacritics of [false, true]) {
      const constructor = { ignoreDiacritics };
      const m = matcher(values, constructor);
      for (const query of [
        "-",
        "-a",
        "-ab",
        "-a/b",
        "ab",
        "aba",
        "",
        "s",
        "st",
        "strasse",
        "strasse🙂",
        "ſ",
        "ſb",
        "k",
        "Kb",
        "ż",
        "żó",
      ]) {
        const options = { algorithm: "fuzzaldrin", recordMatchIndexes: true, maxResults: 3 };
        assert.deepEqual(
          m.match(query, options),
          fresh(values, query, options, constructor),
          query,
        );
      }
      m.match("abc", { algorithm: "fuzzaldrin" });
      m.addCandidates([values.length], ["abcd"]);
      assert.deepEqual(m.matchIds("abcd", { algorithm: "fuzzaldrin" }), [values.length]);
      m.removeCandidates([values.length]);
      assert.deepEqual(m.matchIds("abcd", { algorithm: "fuzzaldrin" }), []);
      values = [...values];
    }
  });
});
