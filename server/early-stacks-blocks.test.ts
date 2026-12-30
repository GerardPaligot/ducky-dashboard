import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { blocked, grows, mergeFirst, stacked } from "./early-stacks.fixture.ts";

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
