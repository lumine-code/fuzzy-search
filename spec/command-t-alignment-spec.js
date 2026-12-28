const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { Matcher } = require("../lib/main");

// Independent enumeration of the scoring contract. This deliberately scans
// every possible next match; production must not pay that cost on dense text.
function reference(value, query, options) {
  const f = Math.fround;
  const slash = (c) => c === "/" || c === "\\";
  const folded = options.caseSensitive ? value : value.toLowerCase();
  const needle = options.caseSensitive ? query : query.toLowerCase();
  const smart = !options.caseSensitive && options.smartCase && /[A-Z]/.test(query);
  const memo = new Map();
  function visit(start, q) {
    if (q === query.length) return { score: 1, positions: [] };
    const key = `${start}/${q}`;
    if (memo.has(key)) return memo.get(key);
    let best = { score: 0, positions: [] };
    const end =
      q && options.maxGap ? Math.min(value.length, start + options.maxGap + 1) : value.length;
    for (let j = start; j < end; j++) {
      if (needle[q] !== folded[j] && !(slash(folded[j]) && (needle[q] === "_" || slash(needle[q]))))
        continue;
      let factor = 1;
      if (j > start) {
        const previous = value[j - 1];
        if (slash(previous)) factor = f(0.9);
        else if (/[-_ 0-9]/.test(previous) || (/[a-z]/.test(previous) && /[A-Z]/.test(value[j])))
          factor = f(0.8);
        else if (previous === ".") factor = f(0.7);
        else factor = q ? Math.max(f(0.2), f(f(0.6) - f((j - start - 1) * f(0.05)))) : f(0.6);
      }
      if ((smart || slash(value[j])) && query[q] !== value[j]) factor = f(factor * 0.001);
      if (q === 0)
        factor = f(
          factor /
            (value.length - Math.max(0, value.lastIndexOf("/", j), value.lastIndexOf("\\", j))),
        );
      const suffix = visit(j + 1, q + 1);
      const score = f(factor * suffix.score);
      if (score > best.score) best = { score, positions: [j, ...suffix.positions] };
    }
    memo.set(key, best);
    return best;
  }
  const result = visit(0, 0);
  return { score: f(query.length * result.score), positions: result.positions };
}

describe("Dense Command-T alignment", () => {
  it("uses the nearest parent separator on both sides of the short path cutoff", () => {
    for (const length of [127, 128, 129]) {
      for (const prefix of ["a/b\\c", "\\\\host\\a//b\\c", "dir/sub\\ab/c", "dir\\sub/a\\bc"]) {
        const value = prefix + "/".padEnd(length - prefix.length, "x");
        const m = new Matcher([0], [value]);
        for (const query of ["a", "ab", "abc", "/b", "_bc"]) {
          const expected = reference(value, query, {});
          const [result] = m.match(query, { recordMatchIndexes: true });
          assert.equal(result?.score ?? 0, expected.score);
          if (result) assert.deepEqual(result.matchIndexes, expected.positions);
        }
      }
    }
  });

  it("keeps sparse refinement scores and leftmost ties across separators and gaps", () => {
    const values = [
      "src/search/SelectList.js",
      "src\\search\\SelectList.js",
      "a-b-c-ab-c",
      "abababc",
      "a.b..c",
      "aBbCc/aBC",
      "abc//",
      "aa//a/",
      "src/test/aaabc",
      ...Array.from({ length: 14 }, (_, gap) => "ab" + "x".repeat(gap) + "c-c"),
    ];
    for (const options of [{}, { smartCase: true }, { caseSensitive: true }, { maxGap: 2 }]) {
      const matcher = new Matcher(
        values.map((_, i) => i),
        values,
      );
      for (const query of ["abc", "aBC", "src", "srcl", "sSl", "a_c", "a/c", "//", "a//"]) {
        const results = new Map(
          matcher
            .match(query, { ...options, recordMatchIndexes: true })
            .map((item) => [item.id, item]),
        );
        for (const [id, value] of values.entries()) {
          const expected = reference(value, query, options);
          const actual = results.get(id);
          assert.equal(
            actual?.score ?? 0,
            expected.score,
            JSON.stringify({ value, query, options }),
          );
          if (actual) assert.deepEqual(actual.matchIndexes, expected.positions);
        }
      }
    }
  });

  it("keeps single and paired character scores and earliest ties on short paths", () => {
    const values = [
      "",
      "x",
      "aa",
      "ab/ab",
      "a\\b/a-b",
      "a/b/ab//",
      "aa.aB",
      "a   b_b",
      "ab12aabb",
      "some/file.js",
      "SubDir\\Inner\\a.b",
      "a-b.a-b",
      "x".repeat(125) + "ab",
      "x".repeat(126) + "ab",
      "a".repeat(110) + "b".repeat(12),
      ...Array.from({ length: 14 }, (_, gap) => "a" + "x".repeat(gap) + "b-b"),
    ];
    const ids = values.map((_, i) => i);
    for (const options of [{}, { caseSensitive: true }, { smartCase: true }, { maxGap: 2 }]) {
      const matcher = new Matcher(ids, values);
      for (const query of ["a", "B", "s", "ab", "ba", "aa", "aB", ".b", "fb", "a_", "/b", "xx"]) {
        const actual = new Map(
          matcher
            .match(query, { ...options, algorithm: "command-t", recordMatchIndexes: true })
            .map((result) => [result.id, result]),
        );
        for (const [id, value] of values.entries()) {
          const expected = reference(value, query, options);
          const result = actual.get(id);
          assert.equal(
            result?.score ?? 0,
            expected.score,
            JSON.stringify({ value, query, options }),
          );
          if (result) assert.deepEqual(result.matchIndexes, expected.positions);
        }
      }
    }
  });

  it("keeps the exact score on the former worst-case input", () => {
    const value = "a".repeat(908) + "b";
    const query = "a".repeat(10) + "b";
    const matcher = new Matcher([0], [value]);
    const [result] = matcher.match(query, { recordMatchIndexes: true });
    assert.equal(result.score, 0.007260726299136877);
    assert.deepEqual(
      result.matchIndexes,
      Array.from({ length: 11 }, (_, i) => i + 898),
    );
  });

  it("agrees with exhaustive suffix search for scores, gap bounds and tie alignments", () => {
    let seed = 0x12345678;
    const random = (n) => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) % n;
    };
    for (let sample = 0; sample < 96; sample++) {
      const alphabet = "aaaabbAB/_- .1";
      const value = Array.from(
        { length: 128 + random(64) },
        () => alphabet[random(alphabet.length)],
      ).join("");
      const query = ["ab", "aab", "Ab", "a_b", "a/b", "a\\b"][sample % 6];
      const options = {
        caseSensitive: sample % 4 === 0,
        smartCase: sample % 4 === 1,
        maxGap: [0, 1, 8, 9, 10, 11, 20, 100][Math.floor(sample / 6) % 8],
        recordMatchIndexes: true,
      };
      const expected = reference(value, query, options);
      const actual = new Matcher([0], [value]).match(query, options)[0];
      assert.equal(actual?.score ?? 0, expected.score, JSON.stringify({ sample, query, options }));
      if (actual) assert.deepEqual(actual.matchIndexes, expected.positions, `sample ${sample}`);
    }
  });
});
