const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { Matcher } = require("../lib/main");

describe("Versioned score modifiers", () => {
  for (const algorithm of ["command-t", "fuzzaldrin"]) {
    it(`reuses adjusted scores until the function or version changes with ${algorithm}`, async (t) => {
      const matcher = new Matcher([0, 1, 2], ["main.js", "src/main.js", "test/main.js"]);
      let wanted = 2;
      const modify = t.mock.fn((score, id) => (id === wanted ? score * 10 : 0));
      const options = { algorithm, scoreModifier: modify, scoreModifierVersion: 0 };
      const first = matcher.match("main", options);
      assert.deepEqual(
        first.map((row) => row.id),
        [2],
      );
      assert.equal(modify.mock.callCount(), 3);
      assert.deepEqual(matcher.match("main", options), first);
      assert.deepEqual(await matcher.matchIdsAsync("main", options), [2]);
      assert.equal(modify.mock.callCount(), 3);
      wanted = 1;
      assert.deepEqual(matcher.matchIds("main", options), [2]);
      options.scoreModifierVersion++;
      assert.deepEqual(matcher.matchIds("main", options), [1]);
      assert.equal(modify.mock.callCount(), 6);
      options.scoreModifier = (score, id) => (id === 0 ? score : 0);
      assert.deepEqual(matcher.matchIds("main", options), [0]);
      assert.deepEqual(
        matcher.matchIds("main", { algorithm }),
        new Matcher([0, 1, 2], ["main.js", "src/main.js", "test/main.js"]).matchIds("main", {
          algorithm,
        }),
      );
    });

    it(`keeps scores reusable across limits and roots, but not candidate edits with ${algorithm}`, (t) => {
      const matcher = new Matcher([0, 1, 2], ["main.js", "src/main.js", "test/main.js"]);
      const modify = t.mock.fn((score) => score);
      const options = { algorithm, scoreModifier: modify, scoreModifierVersion: "stable" };
      matcher.matchIds("main", { ...options, maxResults: 1 });
      const all = matcher.matchIds("main", options);
      assert.equal(all.length, 3);
      matcher.matchIds("main", { ...options, rootPath: "test" });
      assert.equal(modify.mock.callCount(), 3);
      matcher.setCandidates([0, 1], ["main.js", "other.js"]);
      assert.deepEqual(matcher.matchIds("main", options), [0]);
      assert.equal(modify.mock.callCount(), 4);
    });

    it(`snapshots versions and never publishes cancelled adjustments with ${algorithm}`, async () => {
      const values = Array.from({ length: 1025 }, (_, i) => `main-${i}`);
      const matcher = new Matcher(
        values.map((_, i) => i),
        values,
      );
      const options = {
        algorithm,
        scoreModifier: (score, id) => (id === 0 ? score : 0),
        scoreModifierVersion: 0,
      };
      const first = matcher.matchIdsAsync("main", options);
      options.scoreModifierVersion = 1;
      options.scoreModifier = (score, id) => (id === 1 ? score : 0);
      const second = matcher.matchIdsAsync("main", options);
      assert.deepEqual(await first, [0]);
      assert.deepEqual(await second, [1]);
      const controller = new AbortController();
      const reason = new Error("cancel scores");
      const cancelled = {
        ...options,
        scoreModifierVersion: 2,
        scoreModifier: () => {
          controller.abort(reason);
          return 0;
        },
      };
      await assert.rejects(
        matcher.matchIdsAsync("main", cancelled, { signal: controller.signal }),
        (error) => error instanceof Error && error.message === reason.message,
      );
      assert.deepEqual(matcher.matchIds("main", options), [1]);
    });
  }

  it("counts retained adjusted scores against the query-cache memory limit", () => {
    const values = Array.from({ length: 100000 }, (_, i) => `main-${i}`);
    const matcher = new Matcher(
      values.map((_, i) => i),
      values,
    );
    const options = {
      algorithm: "fuzzaldrin",
      scoreModifier: (score) => score,
      scoreModifierVersion: 0,
    };
    for (const query of ["m", "ma", "mai", "main", "main1", "main2"])
      matcher.matchIds(query, options);
    assert.ok(matcher.cacheBytes <= 8 * 1024 * 1024);
    for (const job of matcher.jobs.values()) {
      assert.equal(
        job.bytes,
        (job.raw?.byteLength ?? 0) +
          (job.order?.byteLength ?? 0) +
          (job.eligible?.byteLength ?? 0) +
          (job.endpoints?.byteLength ?? 0) +
          (job.modifiedScores?.byteLength ?? 0),
      );
    }
  });
});
