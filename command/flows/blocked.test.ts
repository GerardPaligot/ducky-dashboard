import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { answer, asks, go, looking } from "../../server/unblock.fixture.ts";
import { check, corrected, here } from "../../server/unblock-pushed.fixture.ts";
import { task } from "../../server/roadmaps.fixture.ts";
import { flow } from "../flow.fixture.ts";

test("The Chief of Staff answers a blocked agent, and the owner answers the next question", async (t) => {
  const l = await looking(t);
  const f = await flow(l.w, task(1));
  assert.ok(!(await f.state()).needsYou);
  await f.after(() => answer(l.w, go));
  assert.match(l.w.state.sent.at(-1)!.prompt, /Run them again\./);

  // This one is not for the Chief of Staff.
  await f.after(() => l.stops("Can the app forget the old photos?"));
  await f.after(() => answer(l.w, asks));
  assert.ok((await f.state()).needsYou);
  const { text } = await f.act("answer", "1");
  assert.match(text, /forget the old photos/);
  await f.step("answer", "1", "Keep them for a year.");
  await l.w.observe();
  assert.match(l.w.state.sent.at(-1)!.prompt, /Keep them for a year\./);
  assert.ok(!(await f.state()).needsYou);
});

test("An agent that pushed without a pull request is asked to open it", async (t) => {
  const h = await here(t);
  const { l, f: work, w } = h;
  await corrected(h);
  h.pushes();
  await check(h, 6);
  w.state.listed = true;
  const f = await flow(w, task(1));
  assert.equal(h.asked().length, 1);
  assert.ok(!(await f.state()).needsYou);

  // It does nothing, so the block stays until the owner answers and the agent opens it.
  await f.after(() => w.end(l.author));
  await check(h, 3);
  assert.ok(
    (await l.at())[0],
    "The block ended before the agent did something",
  );
  await f.after(async () => {
    await work.opens({ mine: true, taskIds: [task(1)] });
    w.state.openPulls = [w.state.pull!];
  });
  await check(h);
  assert.deepEqual((await f.state()).pulls, [7]);
  assert.equal((await l.at())[0], undefined);
});
