const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { Matcher } = require("../lib/main");

describe("scoring profiles", () => {
  for (const algorithm of ["command-t", "fuzzaldrin"]) {
    const path = { algorithm, scoringProfile: "path" };
    const command = { algorithm, scoringProfile: "command" };
    it(
      "prefers complete identifiers, titles and explicit revisions with " + algorithm,
      async () => {
        const names = [
          "[d] ab-xy 1234-1-10 2020-03 ac.pdf",
          "[d] ab-xy 1234-1-1 2020-03 ac.pdf",
          "[d] ab-xy 1234-1-1 2022-10 ap1.pdf",
          "[d] ab-xy 1234-1-1 2019-01 Ogólne zasady projektowania.pdf",
          "[d] ab-xy 1234-1-3 2021-10 ac.pdf",
        ].map((n) => "C:\\Docs\\" + n);
        const m = new Matcher(
          names.map((_, i) => i),
          names,
          { ignoreDiacritics: true },
        );
        const key = "ab-xy 1234-1-1";
        for (const [suffix, first] of [
          ["", 3],
          [" ac", 1],
          [" ap1", 2],
          ["0", 0],
          [" 2019", 3],
        ]) {
          const q = key + suffix;
          const before = m.matchIds(q, { algorithm });
          const ids = m.matchIds(q, path);
          assert.equal(ids[0], first);
          assert.deepEqual(new Set(ids), new Set(before));
          assert.deepEqual(await m.matchIdsAsync(q, path), ids);
          assert.deepEqual(m.matchIds(q, { algorithm, scoringProfile: "default" }), before);
          assert.deepEqual(m.matchIds(q, { ...path, maxResults: 1 }), [first]);
          const result = m.match(q, { ...path, recordMatchIndexes: true })[0];
          assert.deepEqual(m.getMatchIndexes(first, q, path), result.matchIndexes);
          assert.ok(result.score > 0 && result.score <= 1);
        }
      },
    );
    it("keeps labels ahead of metadata and traces reversed words with " + algorithm, async () => {
      const primaryTexts = [
        "Open Repository: File",
        "Application: Open File",
        "Tools: Refresh",
        "Editor: Fold All",
      ];
      const titles = primaryTexts.map(
        (v, i) => v + (i === 2 ? " Open File" : " Description of this action"),
      );
      const m = new Matcher([0, 1, 2, 3], titles, { primaryTexts });
      assert.equal(m.matchIds("open file", command)[0], 1);
      assert.equal(m.matchIds("fa", command)[0], 3);
      assert.equal(m.matchIds("refresh", command)[0], 2);
      assert.equal(m.matchIds("editor: fold all", command)[0], 3);
      assert.equal(m.matchIds("description", command).length, 3);
      assert.deepEqual(m.matchIds("foldalleditor", command), []);
      assert.deepEqual(m.matchIds("fold all editor", { algorithm }), []);
      const q = "fold all editor";
      const pending = m.matchIdsAsync(q, { ...command });
      assert.deepEqual(await pending, [3]);
      assert.deepEqual(m.matchIds(q, command), [3]);
      assert.deepEqual(
        m.getMatchIndexes(3, q, command),
        [0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 13, 14, 15],
      );
      assert.deepEqual(m.matchIds("foldalleditor", command), []);
      assert.deepEqual(m.matchIds("fold fold editor", command), []);
      assert.deepEqual(
        m.matchIds("open file", { ...command, scoreModifier: (_, id) => (id === 2 ? 1 : 0) }),
        [2],
      );
    });
    it("uses the current primary field after replacing identical text with " + algorithm, () => {
      const m = new Matcher();
      const titles = [
        "feature/fix-429 author comment with a long description",
        "main merge feature/fix-429",
      ];
      m.addCandidates([1, 2], titles, ["feature/fix-429", "main"]);
      assert.equal(m.matchIds("fix-429", { algorithm })[0], 1);
      m.setCandidates([1, 2], titles, ["feature", "main merge feature/fix-429"]);
      assert.equal(m.matchIds("fix-429", { algorithm })[0], 2);
      assert.throws(() => m.setCandidates([1], ["text"], ["body"]), /prefix/);
      assert.equal(m.matchIds("fix-429", { algorithm })[0], 2);
      m.setCandidates([1, 2], titles);
      assert.deepEqual(
        m.matchIds("fix-429", { algorithm }),
        new Matcher([1, 2], titles).matchIds("fix-429", { algorithm }),
      );
    });
  }
  it("keeps expanded folds and astral offsets in the original label", () => {
    const m = new Matcher([], [], { ignoreDiacritics: true });
    const primaryText = "Łódź: Straße 🙂";
    const options = {
      algorithm: "fuzzaldrin",
      scoringProfile: "command",
      recordMatchIndexes: true,
      primaryText,
    };
    assert.deepEqual(
      m.matchCandidate(primaryText + " Straße", "🙂 strasse", options).matchIndexes,
      [6, 7, 8, 9, 10, 10, 11, 13, 14],
    );
  });
  it("isolates pending ranking options and preserves Command-T constraints", async () => {
    const m = new Matcher([0], ["Editor: Fold All"]);
    const options = { algorithm: "fuzzaldrin", scoringProfile: "command" };
    const pending = m.matchIdsAsync("fold editor", options);
    options.scoringProfile = "default";
    assert.deepEqual(await pending, [0]);
    assert.deepEqual(m.matchIds("fold editor", options), []);
    assert.deepEqual(
      m.matchIds("fold editor", { caseSensitive: true, scoringProfile: "command" }),
      [],
    );
    assert.throws(() => m.matchIds("x", { scoringProfile: "other" }), /profile/);
  });
});
