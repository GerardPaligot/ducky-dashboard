import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Agent } from "../../shared/schema/agents.ts";
import { launchBranch } from "../../shared/launch.ts";
import { type Health, type HealthState } from "../../shared/schema/health.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { canRerun, repairProblem, repairText, withRerun } from "./health.ts";
import { withServices } from "../../shared/services.ts";

const commit = "a".repeat(40);
const url = "https://github.com/example/tools/commit/" + commit;
const since = { commit, at: "2026-07-01T10:00:00Z", title: "Sample", url };
const broken: HealthState = {
  kind: "broken",
  since,
  checks: [{ name: "Unit tests" }],
};
const untested: HealthState = { kind: "untested", since, rerun: true };
const branch = (state: HealthState, more?: Partial<Health>): Health => ({
  repository: "example/tools",
  branch: "main",
  commit,
  url,
  readAt: "2026-07-01T11:00:00Z",
  state,
  ...more,
});
const project: DuckyProject = withServices({
  id: "5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a11",
  name: "Tools",
  repository: "example/tools",
  workspaceName: "Main",
  workspaceId: "main",
  sourceId: "p1",
  tasks: { tracker: "asana", kind: "project", id: "345" },
});
const repair: Assignment = {
  requestId: "0b8e4f6c-2f0e-4d0a-8a55-1f1d5a3c7e01",
  projectId: project.id,
  orchestrator: "paseo",
  provider: "codex",
  profile: "auto",
  repair: commit,
  status: "started",
  agentId: "agent",
  createdAt: "2026-07-01T10:30:00Z",
};
const agent: Agent = {
  ...{ id: "agent", orchestrator: "paseo", provider: "codex" },
  ...{ canStop: true, canOpen: false, title: "Fix main", status: "running" },
  updatedAt: "2026-07-01T10:40:00Z",
};
const data = (health: Health[], more?: Partial<Snapshot>): Snapshot => ({
  ...{ agents: [], tasks: [], prs: [], issues: [], errors: {} },
  projects: [project],
  health,
  ...more,
});

test("A repair starts only while the branch is broken at the commit of the form", () => {
  const asked = branch(broken);
  assert.equal(repairProblem(asked, data([asked])), undefined);
  for (const [now, reason] of [
    [[], /does not know the state of main/],
    [[branch({ kind: "passed" })], /not broken any more/],
    [[branch({ kind: "running", red: true })], /not broken any more/],
    [[branch(untested)], /main was not tested/],
    [[branch(broken, { commit: "b".repeat(40) })], /has a new commit/],
  ] as const)
    assert.match(repairProblem(asked, data([...now])) ?? "", reason);
});

test("A second repair does not start, and a form does not refuse its own launch", () => {
  const asked = branch(broken);
  const busy = data([asked], { agents: [agent], assignments: [repair] });
  assert.equal(repairProblem(asked, busy), "An agent repairs it.");
  assert.equal(repairProblem(asked, busy, repair.requestId), undefined);
});

test("The page says who repairs a branch", () => {
  const pull = { number: 7, url: "https://github.com/example/tools/pull/7" };
  const launch = repair;
  assert.equal(
    repairText({ launch, state: "working", pull }),
    "An agent repairs it. It opened #7.",
  );
  assert.equal(
    repairText({ launch, state: "open", pull }),
    "Pull request #7 repairs it, and waits for its merge.",
  );
  // The branch of the launch is what links them, so the form names it too.
  const pr: PR = {
    ...{ ...pull, title: "Sample", ci: "passed", review: "pending" },
    ...{ branch: launchBranch(repair.requestId), isCrossRepository: false },
  };
  const ended = { ...repair, ended: true };
  const waiting = data([branch(broken)], { assignments: [ended], prs: [pr] });
  assert.match(repairProblem(branch(broken), waiting) ?? "", /#7 repairs it/);
});

test("Checks run again only for the commit on screen, and only once", () => {
  const asked = branch(untested);
  const other = branch(untested, {
    ...{ repository: "example/other", commit: "c".repeat(40) },
  });
  const before = data([asked, other]);
  assert(canRerun(asked, before));
  assert(!canRerun({ ...asked, commit: "b".repeat(40) }, before));
  assert(!canRerun(asked, data([branch({ kind: "untested", since })])));
  assert(!canRerun(asked, data([])));
  const after = withRerun(before, commit);
  assert(!canRerun(asked, after));
  assert(canRerun(other, after));
  assert.deepEqual(after.health![0].state, { kind: "running", red: true });
});
