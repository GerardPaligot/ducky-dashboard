import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { forOverview, historyFor, withPaths } from "./history.ts";
import { type Agent } from "./schema/agents.ts";
import { type Assignment } from "./schema/launch.ts";
import { snapshot, type Snapshot } from "./schema/snapshot.ts";

const agent = (id: string, paths: Partial<Agent>): Agent => ({
  ...{ id, title: id, provider: "claude", orchestrator: "orca" },
  ...{ canStop: false, canOpen: true, status: "done", updatedAt: "" },
  workspace: { id: "/work/topic", name: "Topic" },
  ...paths,
});

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const launch = (n: number): Assignment => ({
  ...{ requestId: uuid(n), projectId: "app", taskId: "done" },
  ...{ orchestrator: "orca", profile: "auto", provider: "claude" },
  ...{ status: "started", createdAt: "", instructions: "Say little." },
});

const data = (more: Partial<Snapshot>): Snapshot => ({
  ...{ agents: [], prs: [], tasks: [], errors: {} },
  ...more,
});

test("A page gets the paths of each agent back", () => {
  const agents = [
    agent("root", { cwd: "/work/topic", checkout: "/work/topic" }),
    agent("below", { cwd: "/work/topic/app", checkout: "/work/topic" }),
    agent("outside", { cwd: "/other", checkout: "/other" }),
    agent("unknown", { cwd: "/work/topic" }),
    agent("nowhere", {}),
    agent("alone", { workspace: undefined, cwd: "/x", checkout: "/x" }),
  ];
  const sent: Snapshot = JSON.parse(
    JSON.stringify(forOverview(data({ agents }))),
  );
  snapshot.parse(sent);
  assert.equal(JSON.stringify(sent).split("/work/topic").length - 1, 7);
  assert.deepEqual(withPaths(sent).agents, JSON.parse(JSON.stringify(agents)));
});

test("A launch stays while something names it, without its instructions", () => {
  const assignments = [launch(1), launch(2)];
  // Also a field that did not exist when this was written.
  const kept = forOverview(
    data({ assignments, ...{ later: { launch: uuid(2) } } }),
  );
  assert.deepEqual(
    kept.assignments?.map((a) => [a.requestId, "instructions" in a]),
    [[uuid(2), false]],
  );
  assert.equal(
    historyFor(uuid(1), {
      ...{ runs: [], designs: [], projects: [] },
      assignments,
    }).assignments[0].instructions,
    "Say little.",
  );
});

test("Only a name that a page shows is sent, and keeps no launch", () => {
  const name = (n: number) => ({
    ...{ launch: uuid(n), local: "ducky/" + uuid(n), remote: "feature/" + n },
  });
  const on = (id: string, n: number) =>
    agent(id, { branch: "ducky/" + uuid(n) });
  const whole = data({
    agents: [on("first", 1), on("second", 1)],
    prs: [{ url: "", branch: name(2).local } as Snapshot["prs"][number]],
    assignments: [1, 2, 3].map(launch),
    names: [name(1), name(2), name(3)],
  });
  const sent = forOverview(whole);
  // The one of an agent without a pull request goes with its agents.
  assert.deepEqual(sent.names, [name(2)]);
  assert.deepEqual(
    sent.agents.map((a) => a.remote),
    ["feature/1", undefined],
  );
  assert.deepEqual(sent.assignments, []);
  assert.deepEqual(withPaths(sent).names, [name(2), name(1)]);
  assert.equal(withPaths(sent).agents[0].remote, undefined);
});

test("A page gets the workspace of each launch back", () => {
  const agents = [agent("made", {}), agent("asked", {})];
  const of = (n: number, more: Partial<Assignment>): Assignment => ({
    ...launch(n),
    // As the schema wants them, because the page reads this answer with it.
    ...{ projectId: uuid(9), taskId: "7", status: "pending" },
    ...more,
  });
  const assignments = [
    of(1, { agentId: "made", workspaceId: "/work/topic" }),
    of(2, { existingAgentId: "asked", workspaceId: "/work/topic" }),
    of(3, { agentId: "made", workspaceId: "/work/other" }),
    of(4, { agentId: "gone", workspaceId: "/work/topic" }),
    of(5, { agentId: "made" }),
  ];
  const sent: Snapshot = JSON.parse(
    JSON.stringify(forOverview(data({ agents, assignments }))),
  );
  snapshot.parse(sent);
  assert.deepEqual(
    sent.assignments?.map((a) => a.workspaceId),
    [".", ".", "/work/other", "/work/topic", undefined],
  );
  assert.deepEqual(
    withPaths(sent).assignments?.map((a) => [a.requestId, a.workspaceId]),
    assignments.map((a) => [a.requestId, a.workspaceId]),
  );
  assert.equal("workspaceId" in withPaths(sent).assignments![4], false);
});
