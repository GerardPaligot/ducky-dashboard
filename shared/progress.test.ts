import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, withProgress, type Facts } from "./progress.ts";
import { type Agent } from "./schema/agents.ts";

const unpushed = { files: 1, commits: 0 };
const kind = (status: Agent["status"], facts: Facts, unread = false) =>
  decide({ status, unread }, facts).kind;

test("The first label that applies wins", () => {
  const all: Facts = { unpushed, completed: true, pull: "closed" };
  assert.equal(kind("running", { ...all, marked: true }), "working");
  assert.equal(kind("waiting", all, true), "answer");
  assert.equal(kind("failed", all, true), "answer");
  assert.equal(kind("done", all, true), "not-pushed");
  assert.equal(kind("done", { pull: "closed" }, true), "finished");
  assert.equal(kind("done", { completed: true }, true), "finished");
  assert.equal(kind("done", { pull: 27 }, true), "unread");
  assert.deepEqual(decide({ status: "idle" }, { pull: 27 }), {
    kind: "pull",
    prNumber: 27,
    note: undefined,
  });
  assert.equal(kind("idle", {}), "finished");
});

test("A security problem from before the pull request needs the owner, whatever happened to its work", () => {
  const all: Facts = {
    ...{ older: "found", followed: "next", unpushed },
    ...{ completed: true, pull: "closed" },
  };
  assert.equal(kind("done", all, true), "needs-you");
  assert.equal(
    kind("done", { older: "found", followed: "ready" }, true),
    "needs-you",
  );
  // Newer work on its task does not settle it.
  const agent = { status: "done", unread: true, cleared: "later" } as Agent;
  const shown = withProgress(agent, all);
  assert.deepEqual(
    [shown.progress!.kind, shown.cleared],
    ["needs-you", undefined],
  );
  assert.equal(kind("done", all), "followed");
  assert.equal(kind("running", all, true), "working");
  assert.equal(kind("waiting", all, true), "answer");
  assert.equal(kind("failed", all, true), "answer");
  assert.equal(kind("done", { ...all, marked: true }, true), "finished");
});

test("An answer that Ducky could not read is not shown as a problem that was found", () => {
  const note = (older: Facts["older"]) => {
    const agent = { status: "done", unread: true } as Agent;
    const { kind, ...shown } = withProgress(agent, { older }).progress!;
    assert.equal(kind, "needs-you");
    return "note" in shown && shown.note;
  };
  assert.match(String(note("unread")), /^Ducky could not read/);
  assert.match(String(note("found")), /^It found .* or did not say/);
});

test("The mark of the owner covers everything but a run", () => {
  for (const status of ["waiting", "failed", "idle", "done"] as const)
    assert.equal(kind(status, { unpushed, marked: true }, true), "finished");
});

test("What could not be checked is said, and is never finished", () => {
  const worktreeProblem = "No worktree";
  for (const facts of [
    { worktreeProblem },
    { worktreeProblem, pull: "closed" as const },
    { worktreeProblem, completed: true },
    { pullProblem: "No GitHub" },
    // Another pull request may be open.
    { pullProblem: "No GitHub", pull: "closed" as const },
  ]) {
    assert.equal(kind("idle", facts), "unchecked");
    const unread = decide({ status: "done", unread: true }, facts);
    assert.equal(unread.kind, "unread");
    assert.ok("note" in unread && unread.note);
  }
  for (const status of ["failed", "done"] as const) {
    const left = decide({ status }, { unpushed, worktreeProblem });
    assert.ok("note" in left && left.note);
  }
  // A completed task does not need its pull requests.
  assert.equal(
    kind("idle", { completed: true, pullProblem: "No GitHub" }),
    "finished",
  );
});

test("Newer work settles a failure and a result to read, but not lost work", () => {
  const cleared = "you started PR reviewer on this task after it";
  const after = (more: Partial<Agent>, facts: Facts = {}) => {
    const agent = withProgress({ cleared, ...more } as Agent, facts);
    return [agent.progress?.kind, !!agent.cleared];
  };
  const unread = { status: "done", unread: true } as const;
  assert.deepEqual(after(unread), ["finished", true]);
  assert.deepEqual(after({ status: "failed" }, { pull: 27 }), ["pull", true]);
  assert.deepEqual(after({ status: "waiting" }), ["answer", false]);
  assert.deepEqual(after(unread, { unpushed }), ["not-pushed", false]);
  assert.deepEqual(after({ status: "failed" }, { unpushed }), [
    "not-pushed",
    false,
  ]);
  // Showing it again would change nothing.
  assert.deepEqual(after(unread, { pull: "closed" }), ["finished", false]);
  assert.deepEqual(after(unread, { marked: true }), ["finished", false]);
});

test("an agent whose question its task handles is in a workflow, unless the owner marked it", () => {
  const label = (facts: Facts, status: Agent["status"] = "waiting") =>
    decide({ status, asksInTask: true }, facts).kind;
  assert.equal(label({}), "followed");
  assert.equal(label({ marked: true }), "finished");
  assert.equal(label({}, "running"), "working");
  assert.equal(decide({ status: "waiting" }, {}).kind, "answer");
});
