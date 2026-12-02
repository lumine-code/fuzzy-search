const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { Matcher } = require("../lib/main");

const create = (values, ignoreDiacritics = false) =>
  new Matcher(
    values.map((_, id) => id),
    values,
    { ignoreDiacritics },
  );

describe("Fuzzy ranking quality", () => {
  it("keeps long overlapping literal scores when case recounts are skipped", () => {
    for (const letter of ["a", "A"]) {
      const matcher = create([letter.repeat(10000)]);
      matcher.match(letter.repeat(1000), { algorithm: "fuzzaldrin" });
      assert.equal(matcher.job.raw[0], 4996865024);
    }
    const query = "Abc".repeat(16);
    const matcher = create([query.toLowerCase() + " " + query]);
    const onlyLater = create(["x".repeat(query.length) + " " + query]);
    assert.equal(
      matcher.match(query, { algorithm: "fuzzaldrin" })[0].score,
      onlyLater.match(query, { algorithm: "fuzzaldrin" })[0].score,
    );
  });
  for (const ignoreDiacritics of [false, true]) {
    it(`finds a better third literal occurrence with accent folding ${ignoreDiacritics}`, () => {
      const matcher = create(["afoo afoo foo", "axxx axxx foo"], ignoreDiacritics);
      const results = matcher.match("foo", { algorithm: "fuzzaldrin", recordMatchIndexes: true });
      assert.deepEqual(
        results.map((row) => row.id),
        [0, 1],
      );
      assert.equal(results[0].score, results[1].score);
      assert.deepEqual(results[0].matchIndexes, [10, 11, 12]);
    });
  }

  it("compares word endings and case at all literal occurrences", () => {
    for (const [value, query, reference] of [
      ["foofoo foo", "foo", "xxxxxx foo"],
      ["FOO FOO foo", "foo", "xxx xxx foo"],
      ["src/latest-latest-test.js", "test", "src/laxxxx-laxxxx-test.js"],
    ]) {
      const matcher = create([value, reference]);
      const result = matcher.match(query, { algorithm: "fuzzaldrin" });
      assert.equal(result[0].id, 0, value);
      assert.ok(result[0].score >= result[1].score, value);
    }
  });

  for (const algorithm of ["command-t", "fuzzaldrin"]) {
    it(`preserves camelCase bonuses while folding accents with ${algorithm}`, async () => {
      for (const values of [
        ["foobar", "FooBar"],
        ["zolccma", "ŻółćĆma"],
        ["strassebaum", "StraßeBaum"],
      ]) {
        const query = values[0].startsWith("foo")
          ? "fb"
          : values[0].startsWith("zolc")
            ? "zc"
            : "sb";
        const matcher = create(values, true);
        const options = { algorithm, recordMatchIndexes: true };
        const results = matcher.match(query, options);
        assert.deepEqual(
          results.map((row) => row.id),
          [1, 0],
          values.join(","),
        );
        assert.ok(results[0].score > results[1].score);
        assert.deepEqual(await matcher.matchIdsAsync(query, options), [1, 0]);
        assert.equal(matcher.matchCandidate(values[1], query, options).score, results[0].score);
        assert.deepEqual(matcher.getMatchIndexes(1, query, options), results[0].matchIndexes);
      }
    });
  }

  it("preserves case-sensitive and smart-case comparisons during accent folding", () => {
    const matcher = create(["Zolc", "Żółć", "żółć"], true);
    assert.deepEqual(matcher.matchIds("Z", { caseSensitive: true }), [0, 1]);
    assert.deepEqual(matcher.matchIds("z", { caseSensitive: true }), [2]);
    const result = matcher.match("Ż", { smartCase: true });
    assert.deepEqual(
      result.map((row) => row.id),
      [0, 1, 2],
    );
    assert.ok(result[1].score > result[2].score * 100);
  });
});
