import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkers, mergeable } from "./final.fixture.ts";
import { found } from "./local.fixture.ts";
import { looks } from "./unblock.fixture.ts";
import { check, corrected, here, type Here } from "./unblock-pushed.fixture.ts";

// Runs before the answer to what Ducky asks GitHub about the branch, just before its message.
function beforeMessage({ w }: Here, run: () => void, then = () => {}) {
  const { readOutcomes } = w.services;
  w.services.readOutcomes = (repository, wanted, late) => {
    if (late === "fresh") run();
    const found = readOutcomes(repository, wanted, late);
    if (late === "fresh") then();
    return found;
  };
  return () => void (w.services.readOutcomes = readOutcomes);
}

test("Work that is reviewed and already pushed goes on to its final check", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  await corrected(h);
  h.pushes();
  await check(h, 6);
  assert.deepEqual(
    [(await l.task()).blocks?.length ?? 0, h.asked().length],
    [0, 1],
    JSON.stringify(await l.at()),
  );
  assert.equal(h.asked()[0].id, l.author);
  await f.opens(mergeable);
  await check(h);
  assert.equal(checkers(w).length, 1, JSON.stringify(await l.at()));
  assert.equal(h.asked().length, 1);
});

test("An agent that pushed in its first turn is reviewed first, and asked once across restarts", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  f.change();
  const head = f.commit();
  h.pushes();
  w.end(l.author);
  await l.look();
  // The question about the commit.
  assert.equal(w.state.sent.length, 1, JSON.stringify(await l.at()));
  assert.equal(h.asked().length, 0);
  f.says("Ready for review: " + head);
  await l.look();
  assert.equal((await l.at())[1], "waiting review");
  assert.equal(h.asked().length, 0);
  await f.reviews();
  await w.restart();
  await check(h);
  assert.equal(h.asked().length, 1, JSON.stringify(await l.at()));
  await w.restart();
  await check(h);
  assert.equal(h.asked().length, 1);
  await f.opens(mergeable);
  await check(h);
  assert.equal(checkers(w).length, 1, JSON.stringify(await l.at()));
  assert.equal((await l.task()).blocks, undefined);
});

test("A pull request that is open just before the message is used, and nothing is asked", async (t) => {
  const h = await here(t);
  const { l, w } = h;
  await corrected(h);
  h.pushes();
  beforeMessage(h, () => w.openPull({ requestId: l.id } as never, mergeable));
  await check(h, 2);
  assert.equal(h.asked().length, 0);
  assert.equal((await l.task()).blocks, undefined);
  assert.equal(checkers(w).length, 1, JSON.stringify(await l.at()));
});

test("A pull request that is closed just before the message stops the task", async (t) => {
  const h = await here(t);
  const { l, w } = h;
  await corrected(h);
  h.pushes();
  beforeMessage(h, () => {
    w.openPull({ requestId: l.id } as never);
    w.state.pullState = "CLOSED";
  });
  await check(h, 2);
  assert.equal(h.asked().length, 0);
  assert.equal((await l.task()).blocks, undefined);
  const [, state, reason] = await l.at();
  assert.match(state!, /^stopped/);
  assert.match(reason!, /#7 was closed without a merge/);
});

test("Ducky waits while GitHub does not say if the branch has a pull request", async (t) => {
  const h = await here(t);
  const { l, w } = h;
  await corrected(h);
  h.pushes();
  const goesOn = beforeMessage(
    h,
    () => (w.state.githubDown = true),
    () => (w.state.githubDown = false),
  );
  await check(h, 3);
  assert.deepEqual([h.asked().length, looks(w).length], [0, 0]);
  const [block, state, note] = await l.at();
  assert.deepEqual([block, state], [undefined, "waiting open"]);
  assert.match(note!, /could not check the branch on GitHub/);
  goesOn();
  await check(h, 2);
  assert.equal(h.asked().length, 1, JSON.stringify(await l.at()));
});

test("A finding about a secret still stops the pull request of a pushed branch", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  await f.writes();
  await f.commits();
  await f.reviews([found("A key is in the code.", { secret: true })]);
  await l.look();
  await f.fixes();
  h.pushes();
  await check(h, 3);
  assert.deepEqual([h.asked().length, looks(w).length], [0, 0]);
  const { state } = await l.task();
  assert.ok(state.kind === "waiting" && state.you, JSON.stringify(state));
});
