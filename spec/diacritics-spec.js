const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { removeDiacritics } = require("..");
const { clean, map } = require("diacritic");

describe("removeDiacritics", () => {
  it("preserves the original replacement for every mapped character", () => {
    for (const [character, replacement] of Object.entries(map)) {
      assert.equal(removeDiacritics(character), replacement, character);
    }
  });

  it("preserves unmapped UTF-16 code units and decomposed accents", () => {
    const unmapped = "ASCII, e\u0301, 𝟙, אֶרֶץ, \uD800 and \uDC00";
    assert.equal(
      removeDiacritics(`Łódź, Þing, Œuvre, ${unmapped}`),
      `Lodz, Thing, oeuvre, ${unmapped}`,
    );
  });

  it("retains the original empty-input and split behavior", () => {
    const arrayLike = { length: 1, split: () => ({ 0: "Ł", length: 1 }) };
    for (const input of [undefined, null, false, 0, 1, "", {}, [], Object("é"), arrayLike]) {
      assert.equal(removeDiacritics(input), clean(input));
    }
    assert.throws(() => removeDiacritics(["é"]), TypeError);
  });
});
