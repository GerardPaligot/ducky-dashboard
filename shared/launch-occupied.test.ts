import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { occupied } from "./launch.ts";
import { type Agent } from "./schema/agents.ts";

test("An agent that runs or waits for an answer occupies its worktree", () => {
  const updatedAt = "2026-03-10T10:00:00.000Z";
  for (const [status, talk, expected] of [
    ["running", undefined, true],
    ["waiting", undefined, true],
    ["idle", undefined, false],
    // It only reads there.
    ["running", "1", false],
  ] as const) {
    const workspace = {
      id: "/app/topic",
    } as Agent["workspace"];
    const agents = [{ id: "one", status, talk, updatedAt, workspace }];
    assert.equal(occupied({ agents }, "/app/topic"), expected, status);
    assert.equal(occupied({ agents }, "/app/other"), false);
  }
});
