import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { head, said, world } from "./merge.fixture.ts";

test("A pull request of a stack is merged in the way of stacks, with the choice of the owner", async (t) => {
  const { g, merge } = await world(t);
  g.stack = [
    { number: 6, state: "closed" },
    { number: 7, state: "open" },
  ];
  assert.equal((await merge({ method: "rebase" })).status, 200);
  assert.equal(g.merges.length, 1);
  const [sent] = g.merges;
  assert.ok(
    sent.includes("merge_method=rebase") && sent.includes("sha=" + head),
  );
});

test("What GitHub says of a merge in a stack reaches the owner", async (t) => {
  const { g, merge } = await world(t);
  g.stack = [{ number: 7, state: "open" }];
  const refused = (message: string) => {
    g.enqueue = () => {
      throw Object.assign(said("gh: HTTP 400"), {
        stdout: JSON.stringify({ status: "failed", details: { message } }),
      });
    };
    return merge();
  };
  const rule =
    "At least 1 approving review is required by reviewers with write access.";
  assert.deepEqual(await refused(rule), {
    status: 409,
    body: { error: `GitHub refused: ${rule} Nothing was merged.` },
  });
  assert.match(
    (await refused("Pull request head branch was modified.")).body.error,
    /^This pull request changed\./,
  );
  g.stack.unshift({ number: 6, state: "open" });
  assert.deepEqual((await merge()).body, {
    error: "GitHub refused: Merge #6 first. Nothing was merged.",
  });
  assert.equal(g.merges.length, 2);
});
