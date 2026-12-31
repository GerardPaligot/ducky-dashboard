import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type RunState, type ShownRun } from "../../shared/schema/workflows.ts";
import { fixingOf, fixingText, queuedText } from "./fixing.ts";

const review: RunState = { kind: "waiting", step: "review" };

const says = ({
  correcting = 1,
  queued = 0,
  sends = ["old", "last"],
  state = review,
  status,
}: {
  correcting?: number;
  queued?: number;
  sends?: string[];
  state?: RunState;
  // Of the agent that got the message. Without it, the message did not start.
  status?: Agent["status"];
}) => {
  const run = { state, local: { sends, correcting, queued } };
  const message = (requestId: string) => ({
    ...{ requestId, existingAgentId: "author" },
  });
  const found = fixingOf(run as unknown as ShownRun, {
    agents: [{ id: "author", status } as Agent],
    // The earlier message says nothing about the last one.
    assignments: [
      message("old"),
      ...(status ? [message("last")] : []),
    ] as Assignment[],
  });
  return found && [found.kind, fixingText(found), queuedText(found)];
};

test("The corrections say who works, who waits and who did not answer", () => {
  const until = "until its turn ends";
  assert.deepEqual(says({ status: "running" }), [
    ...["working", "corrects 1 finding", undefined],
  ]);
  assert.deepEqual(says({ status: "running", correcting: 2, queued: 1 }), [
    ...["working", "corrects 2 findings", `1 more finding waits ${until}`],
  ]);
  // It asks inside its turn.
  assert.equal(says({ status: "waiting" })![0], "working");
  // Every finding has its answer, and the turn goes on.
  assert.deepEqual(says({ status: "running", correcting: 0, queued: 2 }), [
    ...["working", "is working", `2 findings wait ${until}`],
  ]);
  // The later ones still go in this message.
  assert.deepEqual(says({ queued: 1 }), [
    ...["waiting", "has not started to correct 2 findings", undefined],
  ]);
  assert.deepEqual(says({ status: "done", queued: 2 }), [
    ...["silent", "has not answered 1 finding", "2 more findings wait"],
  ]);
});

test("The corrections stay on the task once every reviewer ended", () => {
  const state: RunState = { kind: "waiting", step: "fix" };
  assert.deepEqual(
    says({ state, status: "running", correcting: 2, queued: 2 }),
    [
      ...["working", "corrects 2 findings"],
      "2 more findings wait until its turn ends",
    ],
  );
});

test("Nothing is said without a finding to correct", () => {
  assert.equal(says({ sends: [], status: "running" }), undefined);
  assert.equal(says({ correcting: 0, status: "running" }), undefined);
  assert.equal(says({ correcting: 0 }), undefined);
  // The next message goes out soon.
  assert.equal(says({ correcting: 0, queued: 1, status: "done" }), undefined);
  const open: RunState = { kind: "waiting", step: "open" };
  assert.equal(says({ state: open, status: "running" }), undefined);
  const stopped: RunState = { ...review, kind: "stopped", reason: "No." };
  assert.equal(says({ state: stopped, status: "running" }), undefined);
});
