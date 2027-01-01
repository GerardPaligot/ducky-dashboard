import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { keyOf, sendName } from "./branches.fixture.ts";
import { pair } from "./early.fixture.ts";
import {
  blocked,
  grows,
  mergeFirst,
  ready,
  stacked,
  stackWorld,
} from "./early-stacks.fixture.ts";

for (const [name, act, undo, why] of blocked)
  test(`An update waits with ${name}`, async (t) => {
    const s = await stacked(t);
    const { l, two } = s;
    await grows(s);
    await act(s);
    await l.look();
    assert.equal(
      await two.where(),
      "waiting update Ducky updates it later: " + why,
    );
    assert.equal(l.pushed(), 0);
    await undo(s);
    await l.look();
    assert.equal(l.pushed(), 1);
    assert.equal(await two.where(), mergeFirst);
  });

test("The commits of the task below are no work of the one that started from them", async (t) => {
  const l = await stackWorld(t);
  await l.run(pair());
  const one = await l.code(1, { "one.ts": "one" });
  await one.approved();
  await l.opens(1);
  l.w.end(one.author);
  await l.look();
  const two = await l.task(2);
  // It ends without a commit of its own.
  l.w.end(two.author);
  await l.look();
  assert.deepEqual(
    l.w.state.sent.filter((s) => s.id === two.author),
    [],
  );
  assert.match(await two.where(), /no work to send/);
});

test("A branch with only the commits of the task below is not the one of the task above", async (t) => {
  const { l, one, two } = await ready(t);
  const lower = await l.opens(1);
  l.w.end(one.author);
  await l.look();
  const { prompt } = l.w.state.sent.findLast((s) => s.id === two.author)!;
  assert.match(prompt, /open one pull request/);
  const name = "fix/alex/lower";
  l.publish(name, l.there(lower.branch));
  const { body, status } = await sendName(l.w, keyOf(prompt), { name });
  assert.equal(status, 409);
  assert.match(body.error, /already exists/);
});
