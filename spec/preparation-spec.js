const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { Matcher } = require("../lib/main");

describe("Prepared accent-insensitive candidates", () => {
  for (const algorithm of ["command-t", "fuzzaldrin"]) {
    it(`preserves original offsets after compact folding with ${algorithm}`, () => {
      const m = new Matcher([0, 1, 2], ["Żółć", "Æß", "Straße"], { ignoreDiacritics: true });
      const options = { algorithm, recordMatchIndexes: true };
      assert.deepEqual(m.match("zolc", options)[0].matchIndexes, [0, 1, 2, 3]);
      assert.deepEqual(m.match("aess", options)[0].matchIndexes, [0, 0, 1, 1]);
      assert.deepEqual(m.match("strasse", options)[0].matchIndexes, [0, 1, 2, 3, 4, 4, 5]);
      assert.deepEqual(m.getMatchIndexes(0, "zolc", options), [0, 1, 2, 3]);
      assert.deepEqual(m.match("missing", options), []);
    });
  }

  it("keeps offsets across Unicode that is not transliterated", () => {
    const m = new Matcher([0], ["z🙂ó"], { ignoreDiacritics: true });
    assert.deepEqual(
      m.match("zo", { algorithm: "command-t", recordMatchIndexes: true })[0].matchIndexes,
      [0, 3],
    );
  });

  it("preserves the long-input Command-T fallback without a large argument spread", () => {
    const m = new Matcher([0], ["ż".repeat(20000) + "b"], { ignoreDiacritics: true });
    assert.deepEqual(
      m.match("zz", { algorithm: "command-t", recordMatchIndexes: true })[0].matchIndexes,
      [19998, 19999],
    );
  });
});
