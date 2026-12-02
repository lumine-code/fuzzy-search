const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const { Matcher } = require("../lib/main");

describe("Cooperative ranking", () => {
  const values = Array.from({ length: 8193 }, (_, i) => `src/Żółć-${i % 71}/sample-${i}.js`);
  const create = () =>
    new Matcher(
      values.map((_, i) => i),
      values,
      { ignoreDiacritics: true },
    );
  it("prepares scores for a worker round trip without sorting or rescoring them", async (t) => {
    const matcher = create();
    const job = await matcher.scanAsync("sample", { algorithm: "fuzzaldrin" });
    assert.equal(job.order, null);
    assert.equal(job.raw.length, values.length);
    const scoreEligible = t.mock.method(job.fz, "scoreEligible");
    const options = {
      algorithm: "fuzzaldrin",
      scoreModifier: (score, id) => score * (1 + (id % 7)),
    };
    assert.deepEqual(
      await matcher.matchIdsAsync("sample", options),
      create().matchIds("sample", options),
    );
    assert.equal(scoreEligible.mock.callCount(), 0);
  });
  for (const algorithm of ["command-t", "fuzzaldrin"]) {
    it(`retains every result and the exact full ordering for ${algorithm}`, async () => {
      const sync = create();
      const async = create();
      for (const query of ["s", "sa", "sam", "s", "zolc", "notfound", ""]) {
        const options = {
          algorithm,
          rootPath: "src/Żółć-4",
          scoreModifier: (score, id) => (id % 13 === 0 ? 0 : score * (1 + (id % 5))),
        };
        assert.deepEqual(await async.matchIdsAsync(query, options), sync.matchIds(query, options));
      }
      assert.deepEqual(
        await async.matchIdsAsync("s", { algorithm, maxResults: 23 }),
        sync.matchIds("s", { algorithm, maxResults: 23 }),
      );
      assert.deepEqual(
        await async.matchIdsAsync("s", { algorithm }),
        sync.matchIds("s", { algorithm }),
      );
    });
  }
  it("lets queued input run before completion and cancels without caching a partial scan", async () => {
    const matcher = create();
    const abort = new AbortController();
    const reason = new Error("new input");
    // Queue input on the same host task queue. Node does not guarantee whether
    // a zero-delay timer or setImmediate runs first across platforms.
    setImmediate(() => abort.abort(reason));
    await assert.rejects(
      matcher.matchIdsAsync("s", {}, { signal: abort.signal }),
      (error) => error instanceof Error && error.message === reason.message,
    );
    assert.equal(matcher.job, null);
    assert.deepEqual(await matcher.matchIdsAsync("sa"), create().matchIds("sa"));
  });
  it("discards work cancelled after scoring has already started", async () => {
    const matcher = create();
    const abort = new AbortController();
    const reason = new Error("cancel partial work");
    let calls = 0;
    await assert.rejects(
      matcher.matchIdsAsync(
        "s",
        {
          scoreModifier(score) {
            if (++calls === 257) abort.abort(reason);
            return score;
          },
        },
        { signal: abort.signal },
      ),
      (error) => error instanceof Error && error.message === reason.message,
    );
    assert.ok(calls >= 257);
    assert.ok(calls < values.length);
    assert.equal(matcher.job, null);
    assert.deepEqual(await matcher.matchIdsAsync("s"), create().matchIds("s"));
  });
  it("rejects a changed candidate generation and leaves the replacement intact", async () => {
    const matcher = create();
    const pending = matcher.matchIdsAsync("s");
    matcher.setCandidates([0], ["replacement"]);
    await assert.rejects(
      pending,
      (error) =>
        error instanceof Error &&
        error.message === "Candidates changed during asynchronous matching",
    );
    assert.deepEqual(matcher.matchIds("replacement"), [0]);
  });
  it("does not expose an incomplete cache when a score callback throws", async () => {
    const matcher = create();
    await assert.rejects(
      matcher.matchIdsAsync("s", {
        scoreModifier() {
          throw new Error("modifier failed");
        },
      }),
      (error) => error instanceof Error && error.message === "modifier failed",
    );
    assert.deepEqual(await matcher.matchIdsAsync("s"), create().matchIds("s"));
  });
});
