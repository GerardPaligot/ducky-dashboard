import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  branchOf,
  grows,
  mergeFirst,
  stacked,
  type Stacked,
} from "./early-stacks.fixture.ts";
import { memory } from "./repositories.fixture.ts";

for (const [name, act, undo, why] of [
  [
    "another author below",
    ({ l }: Stacked) => l.hub.others.add(71),
    ({ l }: Stacked) => l.hub.others.clear(),
    "#71 is not your pull request.",
  ],
  [
    "another author",
    ({ l }: Stacked) => l.hub.others.add(72),
    ({ l }: Stacked) => l.hub.others.clear(),
    "#72 is not your pull request.",
  ],
  [
    "an agent at work below",
    ({ l, one }: Stacked) => {
      l.w.state.agents.find((a) => a.id === one.author)!.status = "running";
    },
    ({ l, one }: Stacked) => l.w.end(one.author),
    "An agent works on #71.",
  ],
  [
    "changes below that nobody committed",
    ({ one }: Stacked) => one.change("one.ts"),
    ({ one }: Stacked) => memory.reset(one.path, "HEAD"),
    "The worktree of #71 has uncommitted changes.",
  ],
  [
    "changes that nobody committed",
    ({ two }: Stacked) => two.change("two.ts"),
    ({ two }: Stacked) => memory.reset(two.path, "HEAD"),
    "The worktree of #72 has uncommitted changes.",
  ],
  [
    "another branch below",
    ({ one }: Stacked) => memory.checkout(one.path, { create: "aside" }),
    ({ lower, one }: Stacked) => memory.checkout(one.path, lower.branch),
    "The worktree of #71 is on another branch.",
  ],
  [
    "commits below that nobody pushed",
    ({ one }: Stacked) => one.write({ "one.ts": "later" }, "Later"),
    ({ l, lower }: Stacked) => l.publish(lower.branch),
    "#71 has commits that are only on this Mac.",
  ],
  [
    "commits that nobody pushed",
    ({ two }: Stacked) => two.write({ "two.ts": "later" }, "Later"),
    (s: Stacked) => s.l.publish(branchOf(s)),
    "#72 has commits that are only on this Mac.",
  ],
] as const)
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
