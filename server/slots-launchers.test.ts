import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { useWorkbench } from "../shared/harness.fixture.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { comparedIn, skillOf } from "./slots-launchers.ts";

const request = {
  ...{ requestId: "one", profile: "auto", provider: "codex" },
  prompt: "$gone:build Build it.",
} as unknown as ApprovedLaunch;

test("Only a prompt that nobody compares still waits for a plugin that the harness left", () => {
  useWorkbench();
  const waits = (more: object) =>
    skillOf(comparedIn({ request, ...more }), "/plants");
  // The comparison stops it and asks the owner.
  assert.equal(waits({}), undefined);
  // The owner said that it starts as it was approved.
  assert.equal(waits({ asApproved: true }), "gone:build");
  // Ducky wrote the prompt of a split.
  assert.equal(waits({ split: true }), "gone:build");
});
