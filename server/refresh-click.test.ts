import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import "../shared/services.ts";
import { createChanges, share } from "./refresh.ts";
import { why, type Click } from "./refreshes.ts";
import { cached, quietly } from "./sources/cache.ts";

// A source that answers when the test says so, behind a shared refresh.
function world(t: { mock: { timers: { enable: Function; tick: Function } } }) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const reads: ((value: number) => void)[] = [];
  const list = cached(
    () => new Promise<number>((resolve) => reads.push(resolve)),
    60,
  );
  const view = share(
    (_, click?: Click) =>
      why.run({ kind: "refresh", name: "work", ...click }, () => list(quietly)),
    createChanges(),
    { kept: true },
  );
  const later = async (seconds: number) => {
    await setImmediate();
    t.mock.timers.tick(seconds * 1000);
    await setImmediate();
  };
  return { reads, view, later };
}

test("A click during a refresh gives what was read after it, also two clicks", async (t) => {
  const { reads, view, later } = world(t);
  const before = view.show();
  await later(1);
  const first = view.show(true);
  await later(1);
  const second = view.show(true);
  await later(0);
  // The two clicks share one build and one read, which started after the click.
  assert.equal(reads.length, 2);
  reads[0](1);
  reads[1](2);
  assert.equal((await before).value, 1);
  assert.equal((await first).value, 2);
  assert.equal((await second).value, 2);
  assert.equal((await first).unanswered, undefined);
});

test("After half a minute a click takes the older answer", async (t) => {
  const { reads, view, later } = world(t);
  const before = view.show();
  await later(0);
  reads[0](1);
  await before;
  await later(1);
  const click = view.show(true);
  await later(29);
  let done = false;
  void click.then(() => (done = true));
  await setImmediate();
  assert.equal(done, false);
  await later(2);
  assert.equal((await click).value, 1);
});
