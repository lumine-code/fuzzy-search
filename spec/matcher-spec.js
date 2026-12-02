"use strict";

const assert = require("node:assert/strict");
const { beforeEach, describe, it } = require("node:test");
var fuzzyNative = require("../lib/main");

function assertCloseTo(actual, expected, digits = 2) {
  // Round the difference at one extra decimal place before checking the tolerance.
  const scaledDifference = Math.round(Math.abs(actual - expected) * 10 ** (digits + 1));
  assert.ok(
    scaledDifference <= 5,
    `Expected ${actual} to be close to ${expected} at ${digits} digits`,
  );
}

function values(results) {
  return results.map(function (x) {
    return x.value;
  });
}

/** @returns {[number[], string[]]} */
function genIds(values) {
  return [Array.from({ length: values.length }, (_, i) => i), values];
}

describe("fuzzy-search", function () {
  /** @type {import('../lib/main').Matcher} */
  let matcher;
  beforeEach(function () {
    const paths = [
      "",
      "a",
      "ab",
      "abC",
      "abcd",
      "alphabetacappa",
      "AlphaBetaCappa",
      "thisisatestdir",
      "/////ThisIsATestDir",
      "/this/is/a/test/dir",
      "/test/tiatd",
      "/zzz/path2/path3/path4",
      "/path1/zzz/path3/path4",
      "/path1/path2/zzz/path4",
      "/path1/path2/path3/zzz",
    ];

    matcher = new fuzzyNative.Matcher(...genIds(paths));
  });

  it("can match strings", function () {
    var result = matcher.match("abc");
    assert.deepEqual(values(result), ["abC", "abcd", "AlphaBetaCappa", "alphabetacappa"]);

    result = matcher.match("t/i/a/t/d");
    assert.deepEqual(values(result), ["/this/is/a/test/dir"]);

    // Make sure we prefer exact matches > abbreviations > others.
    result = matcher.match("tiatd");
    assert.deepEqual(values(result), [
      "/test/tiatd",
      "/this/is/a/test/dir",
      "/////ThisIsATestDir",
      "thisisatestdir",
    ]);

    // Defaults to case-insensitive matching (favouring the right case).
    result = matcher.match("ABC", { smartCase: true });
    assert.deepEqual(values(result), ["AlphaBetaCappa", "abC", "abcd", "alphabetacappa"]);

    // Spaces should be ignored.
    result = matcher.match("a b\tcappa");
    assert.deepEqual(values(result), ["AlphaBetaCappa", "alphabetacappa"]);

    // There was a bug where this would result in a match.
    result = matcher.match("abcc");
    assert.deepEqual(result, []);
  });

  it("can match strings for alternate scoring", function () {
    let results = matcher.match("tiatd", { algorithm: "fuzzaldrin" });

    // Exact basename match first, then the acronym matches (the path
    // segments and the camelCase word starts), then scattered characters.
    assert.deepEqual(values(results), [
      "/test/tiatd",
      "/this/is/a/test/dir",
      "/////ThisIsATestDir",
      "thisisatestdir",
    ]);
    // Normalized to (0, 1] and strictly descending.
    for (const result of results) {
      assert.ok(result.score > 0);
      assert.ok(result.score <= 1);
    }
    assertCloseTo(results[0].score, 0.9823, 4);
    assertCloseTo(results[1].score, 0.4585, 4);
    assertCloseTo(results[2].score, 0.1221, 4);
    assertCloseTo(results[3].score, 0.0592, 4);

    // Default (file-based) algorithm
    results = matcher.match("tiatd");
    const resultsWithScores = () =>
      results.map((result) => {
        return {
          value: result.value,
          score: Math.round(result.score * 10000) / 10000,
        };
      });
    assert.deepEqual(resultsWithScores(), [
      { value: "/test/tiatd", score: 0.75 },
      { value: "/this/is/a/test/dir", score: 0.1554 },
      { value: "/////ThisIsATestDir", score: 0.1536 },
      { value: "thisisatestdir", score: 0.0536 },
    ]);
  });

  it("can match empty strings for alternate scoring", function () {
    matcher.setCandidates([1, 2, 3], ["hello", "is", "it"]);
    // An empty query scores every candidate as 1, and 'is'/'it' are also
    // tied on length, so only 'hello' is guaranteed to sort last.
    let results = matcher.match("", { algorithm: "fuzzaldrin" });
    const emptyQueryResults = values(results);
    assert.deepEqual(emptyQueryResults.slice(0, 2).sort(), ["is", "it"]);
    assert.deepEqual(emptyQueryResults[2], "hello");

    results = matcher.match("it", { algorithm: "fuzzaldrin" });
    assert.deepEqual(values(results), ["it"]);
  });

  it("can do a case-sensitive search", function () {
    var result = matcher.match("abc", { caseSensitive: true });
    assert.deepEqual(values(result), ["abcd", "alphabetacappa"]);

    result = matcher.match("C", { caseSensitive: true });
    assert.deepEqual(values(result), ["abC", "AlphaBetaCappa"]);
  });

  it("uses smart case", function () {
    var result = matcher.match("ThisIsATestDir", { smartCase: true });
    assert.deepEqual(values(result), [
      "/////ThisIsATestDir",
      "thisisatestdir",
      "/this/is/a/test/dir",
    ]);
  });

  it("respects maxGap", function () {
    var result = matcher.match("abc", { maxGap: 1 });
    assert.deepEqual(values(result), ["abC", "abcd"]);
  });

  it("favours shallow matches", function () {
    var result = matcher.match("zzz", { caseSensitive: true });
    assert.deepEqual(values(result), [
      "/path1/path2/path3/zzz",
      "/path1/path2/zzz/path4",
      "/path1/zzz/path3/path4",
      "/zzz/path2/path3/path4",
    ]);
  });

  it("prefers whole words", function () {
    matcher.setCandidates(...genIds(["testa", "testA", "tes/A"]));
    var result = matcher.match("a");
    assert.deepEqual(values(result), ["tes/A", "testA", "testa"]);
  });

  it("breaks ties by length if root folder is not passed", function () {
    matcher.setCandidates(...genIds(["123/a", "12/a", "1/a"]));
    var result = matcher.match("a");
    assert.deepEqual(values(result), ["1/a", "12/a", "123/a"]);
  });

  it("breaks ties by distance to root folder", function () {
    matcher.setCandidates(
      ...genIds([
        "/A/B/C/file.js",
        "/A/B/file.js",
        "/A/C/D/file.js",
        "/A/REALLY_BIG_NAME/file.js",
        "/A/file.js",
      ]),
    );
    var result = matcher.match("file", { rootPath: "/A/B/C/" });
    assert.deepEqual(values(result), [
      "/A/B/C/file.js",
      "/A/B/file.js",
      "/A/file.js",
      "/A/REALLY_BIG_NAME/file.js",
      "/A/C/D/file.js",
    ]);
  });

  it("can limit to maxResults", function () {
    var result = matcher.match("abc", { maxResults: 1 });
    assert.deepEqual(values(result), ["abC"]);

    result = matcher.match("ABC", { maxResults: 2, smartCase: true });
    assert.deepEqual(values(result), ["AlphaBetaCappa", "abC"]);
  });

  it("can return matchIndexes", function () {
    var result = matcher.match("abc", { recordMatchIndexes: true });
    assert.deepEqual(result[0].matchIndexes, [0, 1, 2]);
    assert.deepEqual(result[1].matchIndexes, [0, 1, 2]);
    // alphabetacappa
    // _    _   _
    assert.deepEqual(result[2].matchIndexes, [0, 5, 9]);
    assert.deepEqual(result[3].matchIndexes, [4, 5, 9]);

    result = matcher.match("t/i/a/t/d", { recordMatchIndexes: true });
    // /this/is/a/test/dir',
    //  _   __ ____   __
    assert.deepEqual(result[0].matchIndexes, [1, 5, 6, 8, 9, 10, 11, 15, 16]);
  });

  it("supports modification", function () {
    var result = matcher.match("abc", { maxResults: 1 });
    assert.deepEqual(values(result), ["abC"]);

    matcher.setCandidates([], []);
    result = matcher.match("abc");
    assert.deepEqual(values(result), []);

    matcher.addCandidates([0, 1], ["abc", "def"]);
    result = matcher.match("abc");
    assert.deepEqual(values(result), ["abc"]);

    matcher.removeCandidates([0]);
    result = matcher.match("");
    assert.deepEqual(values(result), ["def"]);
  });

  it("applies a variable gap penalty", function () {
    const CANDIDATE = "abcdefghijk/test";
    matcher.setCandidates([0], [CANDIDATE]);
    // Gap penalty caps out at 0.2.
    let query = "a/test";
    assertCloseTo(matcher.match(query)[0].score, (0.2 * query.length) / CANDIDATE.length);
    query = "ab/test";
    assertCloseTo(matcher.match(query)[0].score, (0.2 * query.length) / CANDIDATE.length);
    // And then decreases by 0.05.
    query = "abc/test";
    assertCloseTo(matcher.match(query)[0].score, (0.25 * query.length) / CANDIDATE.length);
    query = "abcdefghij/test";
    assertCloseTo(matcher.match(query)[0].score, (0.6 * query.length) / CANDIDATE.length);
    query = "abcdefghijk/test";
    assert.equal(matcher.match(query)[0].score, 1);
  });

  it("supports large strings", function () {
    var longString = "";
    var indexes = [];
    for (var i = 0; i < 500; i++) {
      longString += "ab";
      indexes.push(i * 2, i * 2 + 1);
    }
    matcher.setCandidates([0], [longString]);
    assert.deepEqual(matcher.match(longString, { recordMatchIndexes: true }), [
      {
        score: 1,
        id: 0,
        value: longString,
        matchIndexes: indexes,
      },
    ]);

    // Despite exceeding the scoring threshold, make sure penalties are applied.
    const matches = matcher.match("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    assert.equal(matches.length, 1);
    assert.ok(matches[0].score < 1e-6);
  });

  it("works with non-alpha characters", function () {
    matcher.setCandidates([0, 1], ["-_01234", "01234-"]);
    assert.deepEqual(values(matcher.match("-034")), ["-_01234"]);
  });

  it("ensures that the ids array and the values array are the same length when adding candidates", () => {
    const expectedMessage = "Expected ids array and values array to have the same length";
    assert.throws(
      () => matcher.addCandidates([1, 2, 3], ["a", "b"]),
      (error) => error instanceof Error && error.message === expectedMessage,
    );
    assert.throws(
      () => matcher.addCandidates([1, 2], ["a", "b", "c"]),
      (error) => error instanceof Error && error.message === expectedMessage,
    );
  });

  it("throws (rather than crashing) on non-string candidates or non-number ids", () => {
    // With C++ exceptions disabled, converting the wrong type used to abort the
    // whole process; these must raise catchable JS errors instead.
    assert.throws(
      () => matcher.addCandidates([0], [{}]),
      (error) =>
        error instanceof Error && error.message === "Expected second array to only contain strings",
    );
    assert.throws(
      () => matcher.addCandidates([0], [123]),
      (error) =>
        error instanceof Error && error.message === "Expected second array to only contain strings",
    );
    assert.throws(
      () => matcher.addCandidates(["x"], ["a"]),
      (error) =>
        error instanceof Error &&
        error.message === "Expected first array to only contain unsigned 32-bit integer ids",
    );
    assert.throws(
      () => matcher.removeCandidates([{}]),
      (error) =>
        error instanceof Error &&
        error.message === "Expected array to only contain unsigned 32-bit integer ids",
    );
    // The matcher is still usable afterwards.
    matcher.setCandidates([0, 1], ["abc", "abd"]);
    assert.deepEqual(values(matcher.match("abc")), ["abc"]);
  });

  it("returns match results for duplicate values with different ids", () => {
    matcher.setCandidates([0, 1], ["abc", "abc"]);
    assert.equal(matcher.match("ac").length, 2);
    matcher.setCandidates([0, 0], ["abc", "abc"]);
    assert.equal(matcher.match("ac").length, 1);
  });

  describe("ignoreDiacritics", () => {
    it("matches accented candidates with an unaccented query", () => {
      const m = new fuzzyNative.Matcher(...genIds(["café", "cafeteria", "Málaga", "random"]), {
        ignoreDiacritics: true,
      });
      assert.deepEqual(values(m.match("cafe")).sort(), ["cafeteria", "café"]);
      assert.deepEqual(values(m.match("malaga")), ["Málaga"]);
    });

    it("folds expanding characters like ß -> ss", () => {
      const m = new fuzzyNative.Matcher(...genIds(["Straße", "strasse-other"]), {
        ignoreDiacritics: true,
      });
      assert.deepEqual(values(m.match("strasse")).sort(), ["Straße", "strasse-other"]);
    });

    it("reports match indexes against the original accented value", () => {
      // "café" — folded query "cafe" matches c(0) a(1) f(2) é(3).
      const m = new fuzzyNative.Matcher(...genIds(["café"]), {
        ignoreDiacritics: true,
      });
      const result = m.match("cafe", { recordMatchIndexes: true });
      assert.equal(result.length, 1);
      assert.equal(result[0].value, "café");
      assert.deepEqual(result[0].matchIndexes, [0, 1, 2, 3]);
    });

    it("maps indexes correctly when a fold expands (ß -> ss)", () => {
      // "Straße": S(0) t(1) r(2) a(3) ß(4) e(5). Folded: "strasse".
      // Query "strasse" matches folded s,t,r,a,s,s,e -> original offsets
      // 0,1,2,3,4,4,5 (both folded 's's come from the single ß at offset 4).
      const m = new fuzzyNative.Matcher(...genIds(["Straße"]), {
        ignoreDiacritics: true,
      });
      const result = m.match("strasse", { recordMatchIndexes: true });
      assert.deepEqual(result[0].matchIndexes, [0, 1, 2, 3, 4, 4, 5]);
    });

    it("leaves matching unchanged when disabled (default)", () => {
      const m = new fuzzyNative.Matcher(...genIds(["café", "cafe"]));
      // Without folding, the ASCII query only matches the ASCII candidate.
      assert.deepEqual(values(m.match("cafe")), ["cafe"]);
    });
  });

  describe("Unicode highlight indexes", () => {
    for (const algorithm of ["command-t", "fuzzaldrin"]) {
      for (const ignoreDiacritics of [false, true]) {
        it(`reports UTF-16 offsets with ${algorithm}, folding ${ignoreDiacritics}`, () => {
          const fixtures = [
            ["żółćabc", "abc", [4, 5, 6]],
            ["éclair", "cl", [1, 2]],
            ["🙂abc", "abc", [2, 3, 4]],
            ["a\u0301bc", "bc", [2, 3]],
            ["東京abc", "abc", [2, 3, 4]],
            ["éé", "éé", [0, 1]],
            ["a🙂b", "🙂b", [1, 2, 3]],
            ["a🙂🙂b", "🙂🙂b", [1, 2, 3, 4, 5]],
            ["東京", "東京", [0, 1]],
          ];
          for (const [value, query, expected] of fixtures) {
            const m = new fuzzyNative.Matcher(...genIds([value]), { ignoreDiacritics });
            const results = m.match(query, { algorithm, recordMatchIndexes: true });
            assert.equal(results.length, 1, `${value} / ${query}`);
            assert.deepEqual(results[0].matchIndexes, expected, `${value} / ${query}`);
            const withoutIndexes = m.match(query, { algorithm });
            assert.deepEqual(results[0].score, withoutIndexes[0].score);
            assert.deepEqual(results[0].value, value);
          }
        });
      }

      it(`maps long-query fallback indexes with ${algorithm}`, () => {
        const value = "🙂" + "é".repeat(1100) + "abc";
        const query = "é".repeat(1100) + "abc";
        const m = new fuzzyNative.Matcher(...genIds([value]));
        const result = m.match(query, { algorithm, recordMatchIndexes: true })[0];
        assert.deepEqual(
          result.matchIndexes,
          Array.from({ length: 1103 }, (_, i) => i + 2),
        );
      });
    }
  });

  it("returns matches when using different path separators", () => {
    assert.deepEqual(values(matcher.match("path1_path2_path3_zzz", { caseSensitive: true })), [
      "/path1/path2/path3/zzz",
    ]);
    assert.deepEqual(values(matcher.match("path1_path2_path3_zzz", { caseSensitive: false })), [
      "/path1/path2/path3/zzz",
    ]);

    assert.deepEqual(values(matcher.match("\\path1\\path2\\path3\\zzz", { caseSensitive: true })), [
      "/path1/path2/path3/zzz",
    ]);
    assert.deepEqual(
      values(matcher.match("\\path1\\path2\\path3\\zzz", { caseSensitive: false })),
      ["/path1/path2/path3/zzz"],
    );
  });

  it("returns exact matches than normalized path separator matches", () => {
    matcher.setCandidates(
      [0, 1, 2],
      ["/path1/path2/path3/zzz", "/path1/path2/path3/zzz_ooo", "/path1/path2/path3/zzz/ooo"],
    );

    // The exact match should rank first; the other two candidates are an
    // exact score tie for this query (same matched prefix, same length),
    // so their relative order isn't guaranteed.
    const exactMatches = values(matcher.match("path1/path2/path3/zzz", { caseSensitive: true }));
    assert.deepEqual(exactMatches[0], "/path1/path2/path3/zzz");
    assert.deepEqual(
      exactMatches.slice(1).sort(),
      ["/path1/path2/path3/zzz/ooo", "/path1/path2/path3/zzz_ooo"].sort(),
    );
    assert.deepEqual(values(matcher.match("zzz_ooo", { caseSensitive: true })), [
      "/path1/path2/path3/zzz_ooo",
      "/path1/path2/path3/zzz/ooo",
    ]);
    assert.deepEqual(values(matcher.match("path1/path2/path3/zzz_ooo", { caseSensitive: true })), [
      "/path1/path2/path3/zzz_ooo",
      "/path1/path2/path3/zzz/ooo",
    ]);
    assert.deepEqual(values(matcher.match("path1/path2/path3/zzz_ooo", { caseSensitive: true })), [
      "/path1/path2/path3/zzz_ooo",
      "/path1/path2/path3/zzz/ooo",
    ]);
    assert.deepEqual(values(matcher.match("path1_path2_path3_zzz_ooo", { caseSensitive: true })), [
      "/path1/path2/path3/zzz_ooo",
      "/path1/path2/path3/zzz/ooo",
    ]);
    assert.deepEqual(values(matcher.match("path1/path2_path3/zzz_ooo", { caseSensitive: false })), [
      "/path1/path2/path3/zzz_ooo",
      "/path1/path2/path3/zzz/ooo",
    ]);
    assert.deepEqual(values(matcher.match("zzz/ooo", { caseSensitive: false })), [
      "/path1/path2/path3/zzz/ooo",
    ]);
  });

  it("matches a path separator even when a literal _ or \\ occurs earlier", () => {
    // A literal occurrence before the separator must not cap the search
    // range for the separator-like needle character.
    matcher.setCandidates(...genIds(["lib/foo_utils/bar.js"]));
    assert.deepEqual(values(matcher.match("utils_bar")), ["lib/foo_utils/bar.js"]);

    matcher.setCandidates(...genIds(["\\ab/cd"]));
    assert.deepEqual(values(matcher.match("b\\cd")), ["\\ab/cd"]);
  });

  it("matches backslash-separated paths with /, _ and \\ in the query", () => {
    matcher.setCandidates(...genIds(["src\\main\\app.js"]));
    assert.deepEqual(values(matcher.match("src/app")), ["src\\main\\app.js"]);
    assert.deepEqual(values(matcher.match("src_app")), ["src\\main\\app.js"]);
    assert.deepEqual(values(matcher.match("src\\app")), ["src\\main\\app.js"]);
  });

  it("ranks exact separators above substituted ones for both slash kinds", () => {
    matcher.setCandidates(...genIds(["a/b", "a\\b"]));
    assert.deepEqual(values(matcher.match("a/b")), ["a/b", "a\\b"]);
    assert.deepEqual(values(matcher.match("a\\b")), ["a\\b", "a/b"]);
  });

  it("does not match / against a literal underscore", () => {
    matcher.setCandidates(...genIds(["ab_cd"]));
    assert.deepEqual(values(matcher.match("ab/cd")), []);
  });

  describe("algorithm: fuzzaldrin (fuzzaldrin-plus port)", () => {
    const fz = { algorithm: "fuzzaldrin" };

    it("scores an exact match 1.0 and ranks it above partial matches", () => {
      matcher.setCandidates(...genIds(["select", "selection", "select-list", "so-elect"]));
      const results = matcher.match("select", fz);
      assert.deepEqual(values(results), ["select", "select-list", "selection", "so-elect"]);
      assert.equal(results[0].score, 1);
      for (const result of results) {
        assert.ok(result.score > 0);
        assert.ok(result.score <= 1);
      }
    });

    it("ranks acronym matches far above scattered matches", () => {
      matcher.setCandidates(
        ...genIds(["FooBar", "foo-bar", "foo_bar", "fxoxbxr", "foobar", "flatbush"]),
      );
      const results = matcher.match("fb", fz);
      // The two separator acronyms are exact ties; their mutual order is
      // insertion-dependent.
      assert.deepEqual(values(results).slice(0, 2).sort(), ["foo-bar", "foo_bar"]);
      assert.deepEqual(results[0].score, results[1].score);
      assert.equal(results[2].value, "FooBar"); // camelCase acronym
      assert.ok(results[2].score > 0.5);
      // Scattered matches trail far behind.
      for (const result of results.slice(3)) {
        assert.ok(result.score < 0.1);
      }
    });

    it("lets consecutive runs dominate scattered characters", () => {
      matcher.setCandidates(...genIds(["core.js", "controller.js", "coverage_report.js"]));
      assert.deepEqual(values(matcher.match("core", fz)), [
        "core.js",
        "coverage_report.js",
        "controller.js",
      ]);
    });

    it("interpolates basename and full-path scores by directory depth", () => {
      matcher.setCandidates(...genIds(["main.js", "lib/main.js", "a/b/c/d/main.js", "domain.js"]));
      const results = matcher.match("main", fz);
      assert.deepEqual(values(results), ["main.js", "lib/main.js", "a/b/c/d/main.js", "domain.js"]);
      assertCloseTo(results[0].score, 0.9804, 4);
      assertCloseTo(results[1].score, 0.9551, 4);
      assertCloseTo(results[2].score, 0.9357, 4);
    });

    it("drops the depth preference with usePathScoring: false", () => {
      matcher.setCandidates(...genIds(["main.js", "lib/main.js", "a/b/c/d/main.js", "domain.js"]));
      const results = matcher.match("main", { ...fz, usePathScoring: false });
      // Without path interpolation the exact-basename-after-slash bonus
      // saturates both path candidates at the ceiling, depth notwithstanding.
      assert.deepEqual(values(results), ["lib/main.js", "a/b/c/d/main.js", "main.js", "domain.js"]);
      assert.equal(results[0].score, 1);
      assert.equal(results[1].score, 1);
    });

    it("awards the extension bonus only when enabled", () => {
      matcher.setCandidates(...genIds(["myFile.h", "myFile.html", "myFile.hpp"]));
      const plain = matcher.match("mf.h", fz);
      assert.deepEqual(values(plain), ["myFile.h", "myFile.hpp", "myFile.html"]);

      const bonus = matcher.match("mf.h", { ...fz, useExtensionBonus: true });
      assert.deepEqual(values(bonus), ["myFile.h", "myFile.hpp", "myFile.html"]);
      // The exact-extension match is amplified; the partial ones much less.
      assert.ok(bonus[0].score > plain[0].score * 1.9);
      assert.ok(bonus[0].score - bonus[1].score > plain[0].score - plain[1].score);
    });

    it('treats " _-:/\\" as optional query characters', () => {
      // command-t requires a literal dash; fuzzaldrin only uses it for
      // bonuses (this is also the prefilter-bitmask regression spec).
      matcher.setCandidates(...genIds(["foo/bar", "foo_bar", "foobar", "cat"]));
      assert.deepEqual(values(matcher.match("foo-bar", fz)), ["foo_bar", "foobar", "foo/bar"]);
      assert.deepEqual(matcher.match("foo-bar", { algorithm: "command-t" }), []);

      matcher.setCandidates(...genIds(["abcd"]));
      assert.deepEqual(values(matcher.match("ab/cd", fz)), ["abcd"]);
      assert.deepEqual(matcher.match("ab/cd", { algorithm: "command-t" }), []);
    });

    it("scores both slash kinds identically", () => {
      matcher.setCandidates(...genIds(["src\\main\\app.js", "src/main/app.js", "unrelated.txt"]));
      const results = matcher.match("src/app", fz);
      assert.deepEqual(values(results).sort(), ["src/main/app.js", "src\\main\\app.js"]);
      assert.deepEqual(results[0].score, results[1].score);
    });

    it("does not blind the skip cache on optional-only queries", () => {
      // "-" scores 0 for "cat", but its extension "-a" must still match it.
      matcher.setCandidates(...genIds(["cat", "dog-house"]));
      assert.deepEqual(values(matcher.match("-", fz)), ["dog-house"]);
      assert.deepEqual(values(matcher.match("-a", fz)), ["cat"]);
    });

    it("rescans when the algorithm changes between queries", () => {
      // command-t rejects "a-b" for "abc" (literal dash); the fuzzaldrin
      // query "a-bc" extends it and must not inherit the rejection.
      matcher.setCandidates(...genIds(["abc"]));
      assert.deepEqual(matcher.match("a-b", { algorithm: "command-t" }), []);
      assert.deepEqual(values(matcher.match("a-bc", fz)), ["abc"]);
    });

    it("computes match indexes with the fuzzaldrin alignment", () => {
      const opts = { ...fz, recordMatchIndexes: true };

      matcher.setCandidates(...genIds(["abc"]));
      assert.deepEqual(matcher.match("abc", opts)[0].matchIndexes, [0, 1, 2]);

      // Full-path and basename alignments merge.
      matcher.setCandidates(...genIds(["app/lib/app.js"]));
      assert.deepEqual(matcher.match("app", opts)[0].matchIndexes, [0, 1, 2, 8, 9, 10]);

      // An unmatched optional character yields no index (6 entries for a
      // 7-character query).
      matcher.setCandidates(...genIds(["foobar"]));
      assert.deepEqual(matcher.match("foo-bar", opts)[0].matchIndexes, [0, 1, 2, 3, 4, 5]);
    });

    it("maps fuzzaldrin match indexes through diacritic folding", () => {
      const opts = { ...fz, recordMatchIndexes: true };

      let accented = new fuzzyNative.Matcher(...genIds(["café"]), { ignoreDiacritics: true });
      assert.deepEqual(accented.match("cafe", opts)[0].matchIndexes, [0, 1, 2, 3]);

      // ß expands to "ss": both folded offsets map back to the ß.
      accented = new fuzzyNative.Matcher(...genIds(["Straße"]), { ignoreDiacritics: true });
      assert.deepEqual(accented.match("strasse", opts)[0].matchIndexes, [0, 1, 2, 3, 4, 4, 5]);
    });

    it("normalizes scores to (0, 1]", () => {
      matcher.setCandidates(...genIds(["abc", "x/abc", "abcdef"]));
      const results = matcher.match("abc", fz);
      // The exact-basename-after-slash bonus scores above the flat self-match
      // ceiling and saturates at 1 — genuine fuzzaldrin-plus ordering.
      assert.deepEqual(values(results), ["x/abc", "abc", "abcdef"]);
      assert.equal(results[0].score, 1);
      assert.equal(results[1].score, 1);
      assertCloseTo(results[2].score, 0.8786, 4);
    });
  });
});
