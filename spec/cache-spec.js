const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { Matcher } = require("../lib/main");
const create = (values, options) =>
  new Matcher(
    values.map((_, id) => id),
    values,
    options,
  );

describe("Prepared query integration", () => {
  for (const algorithm of ["command-t", "fuzzaldrin"]) {
    it(`keeps top-N and ID-only results equivalent to the full ordering with ${algorithm}`, () => {
      const values = Array.from({ length: 500 }, (_, id) => `src/${id % 7}/my-file-${id}.js`);
      const matcher = create(values);
      const all = matcher.match("mf", { algorithm });
      for (const maxResults of [1, 30, 200, 700, 0]) {
        const expected = maxResults ? all.slice(0, maxResults) : all;
        assert.deepEqual(matcher.match("mf", { algorithm, maxResults }), expected);
        assert.deepEqual(create(values).match("mf", { algorithm, maxResults }), expected);
        assert.deepEqual(
          matcher.matchIds("mf", { algorithm, maxResults }),
          expected.map((r) => r.id),
        );
      }
    });
    it(`rescans dynamic modifiers before top-N selection with ${algorithm}`, () => {
      const matcher = create(["main.js", "src/main.js", "test/main.js"]);
      let wanted = 2;
      const options = {
        algorithm,
        maxResults: 1,
        scoreModifier: (score, id) => (id === wanted ? score * 100 : 0),
      };
      assert.deepEqual(matcher.matchIds("main", options), [2]);
      wanted = 1;
      assert.deepEqual(matcher.matchIds("main", options), [1]);
      assert.ok(matcher.matchIds("main", { algorithm }).includes(0));
    });
    it(`invalidates scores after every candidate mutation with ${algorithm}`, () => {
      const m = create(["abc", "def"]);
      assert.deepEqual(m.matchIds("a", { algorithm }), [0]);
      m.addCandidates([2], ["ab"]);
      assert.deepEqual(m.matchIds("ab", { algorithm }).sort(), [0, 2]);
      m.removeCandidates([0]);
      assert.deepEqual(m.matchIds("abc", { algorithm }), []);
      m.setCandidates([5], ["abc"]);
      assert.deepEqual(m.matchIds("abc", { algorithm }), [5]);
    });
    it(`keeps highlight-only queries from corrupting narrowing with ${algorithm}`, () => {
      const m = create(["abc", "def"]);
      m.match("d", { algorithm });
      assert.deepEqual(m.getMatchIndexes(0, "ab", { algorithm }), [0, 1]);
      assert.deepEqual(m.matchIds("abc", { algorithm }), [0]);
      assert.equal(m.getMatchIndexes(1, "abc", { algorithm }), null);
    });
    it(`keeps unchanged snapshots valid while evaluating fresh modifiers with ${algorithm}`, () => {
      const values = ["alpha", "alphabet"];
      const m = create(values);
      let selected = 0;
      const options = { algorithm, scoreModifier: (score, id) => (id === selected ? score : 0) };
      assert.deepEqual(m.matchIds("al", options), [0]);
      m.setCandidates([0, 1], values.slice());
      selected = 1;
      assert.deepEqual(m.matchIds("al", options), [1]);
      m.setCandidates([1, 0, 1], ["alpha", "changed", "ignored duplicate"]);
      const expected = new Matcher([1, 0], ["alpha", "changed"]);
      const trace = { algorithm, recordMatchIndexes: true };
      assert.deepEqual(m.match("al", trace), expected.match("al", trace));
      assert.deepEqual(m.getMatchIndexes(0, "changed", trace), [0, 1, 2, 3, 4, 5, 6]);
    });
    it(`does not expose mutable cached results with ${algorithm}`, () => {
      const m = create(["abc"]);
      const options = { algorithm, recordMatchIndexes: true };
      const result = m.match("ab", options);
      result[0].score = -1;
      result[0].matchIndexes.push(99);
      result.length = 0;
      assert.ok(m.match("ab", options)[0].score > 0);
      assert.deepEqual(m.match("ab", options)[0].matchIndexes, [0, 1]);
    });
    it(`handles changing roots, options, shrinking and optional queries with ${algorithm}`, () => {
      const values = ["abc", "Abc", "x/abc", "y/abc", "def", "a-b"];
      const m = create(values);
      for (const query of ["a", "ab", "abc", "ab", "A", "-", "-ab", ""]) {
        for (const extra of [
          {},
          { rootPath: "y" },
          { caseSensitive: true },
          { smartCase: true },
          { maxGap: 1 },
        ]) {
          const options = { algorithm, ...extra };
          assert.deepEqual(m.match(query, options), create(values).match(query, options));
        }
      }
    });
  }
  it("keeps smart case based on the original query before diacritic expansion", () => {
    const m = create(["ßKk"], { ignoreDiacritics: true });
    const result = m.match("K", { smartCase: true, recordMatchIndexes: true });
    // Accent folding retains the uppercase Kelvin sign's case; the trailing
    // lowercase k must not displace the same-case match.
    assert.deepEqual(result[0].matchIndexes, [1]);
  });
  it("validates mutations before changing the candidate set", () => {
    const m = create(["abc"]);
    assert.throws(() => m.setCandidates([1, 2], ["def", null]));
    assert.deepEqual(m.matchIds("abc"), [0]);
    assert.throws(() => m.addCandidates([1, -1], ["def", "ghi"]));
    assert.deepEqual(m.matchIds("def"), []);
  });
});
