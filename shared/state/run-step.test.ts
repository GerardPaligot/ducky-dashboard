import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Snapshot } from "../schema/snapshot.ts";
import { type RunState, type ShownRun } from "../schema/workflows.ts";
import { stepNow } from "./run-step.ts";

type Asked = {
  state?: RunState;
  local?: Partial<NonNullable<ShownRun["local"]>>;
  // The message with the corrections, and how its agent is.
  agent?: string;
  progress?: { kind: string };
};

function says(id: "fix" | "review", { agent, progress, ...run }: Asked) {
  const steps = [{ id: "review" }, { id: "fix", requestId: "fixes" }];
  const whole = {
    ...{ id: "run", steps, state: { kind: "waiting", step: "review" } },
    ...run,
  } as unknown as ShownRun;
  const data = {
    agents: [{ id: "author", status: agent, progress }],
    assignments: agent
      ? ["last", "fixes"].map((requestId) => ({
          ...{ requestId, agentId: "author" },
        }))
      : [],
  } as unknown as Snapshot;
  const step = whole.steps.find((s) => s.id === id)!;
  return stepNow(whole, step, data);
}

const local = { sends: ["last"], correcting: 1, queued: 0 };

test("The step of the corrections says how its message goes", () => {
  const state = { kind: "waiting", step: "fix" } as const;
  assert.equal(says("fix", { local, state }), "waiting");
  assert.equal(says("fix", { local, state, agent: "done" }), "silent");
  assert.equal(says("fix", { local, state, agent: "running" }), "now");
  // The message is about the corrections only.
  const reviewing = { kind: "waiting", step: "review" } as const;
  assert.equal(says("review", { local, state: reviewing }), "now");
});

test("A step says that it needs the owner", () => {
  const state = { kind: "waiting", step: "fix" } as const;
  const progress = { kind: "needs-you" };
  assert.equal(
    says("fix", { local, state, agent: "done", progress }),
    "needs-you",
  );
  const asked = { kind: "waiting", step: "review", you: true } as const;
  assert.equal(says("review", { local, state: asked }), "needs-you");
});

test("A step that a stopped workflow did not reach has not started", () => {
  const state: RunState = {
    ...{ kind: "stopped", step: "review" },
    ...{ reason: "It ended.", at: "2026-01-02T10:00:00.000Z" },
  };
  assert.equal(says("fix", { state }), "not-started");
});

test("A review with only improvements to read has nothing to correct", () => {
  const at = "2026-01-02T10:00:00.000Z";
  const ready = (toRead: number) =>
    says("fix", {
      state: { kind: "ready", at },
      local: { sends: [], correcting: 0, queued: 0, toRead },
    });
  assert.equal(ready(2), "nothing");
  assert.equal(ready(0), "skipped");
});
