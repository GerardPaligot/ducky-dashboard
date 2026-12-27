import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  healthItem,
  healthLabel,
  healthOf,
  holdsMerges,
  redOf,
  repairOf,
  type Red,
} from "./health.ts";
import { launchBranch } from "./launch.ts";
import { type Health, type HealthState } from "./schema/health.ts";
import { type Assignment } from "./schema/launch.ts";
import { type ShownRun } from "./schema/workflows.ts";

const minute = 60_000;
const ago = (minutes: number) =>
  new Date(Date.now() - minutes * minute).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

const since = {
  ...{ commit: "b".repeat(40), at: ago(120), title: "Rename the tabs" },
  url: "https://github.com/example/app/pull/3",
};
const broken: Red = {
  ...{ kind: "broken", since },
  checks: [{ name: "Tests" }],
};
const untested: Red = { kind: "untested", since };
const main = (state: HealthState): Health => ({
  ...{ repository: "Example/App", branch: "trunk", commit: "c".repeat(40) },
  ...{ url: "https://github.com/example/app", readAt: ago(0), state },
});

test("A project finds the health of its repository, however GitHub writes its name", () => {
  const health = [main(broken)];
  assert.equal(healthOf("example/app", { health }), health[0]);
  assert.equal(healthOf("example/other", { health }), undefined);
  assert.equal(healthOf(undefined, { health }), undefined);
  assert.equal(healthOf("example/app", {}), undefined);
  assert.equal(healthItem("Example/App"), healthItem("example/app"));
});

test("Only a branch that is broken or not tested is red, and only a good one lets merges go on", () => {
  const cases: [HealthState, string | undefined, RegExp | undefined][] = [
    [{ kind: "none" }, undefined, undefined],
    [{ kind: "passed" }, undefined, undefined],
    [{ kind: "running" }, undefined, undefined],
    [{ kind: "running", red: true }, undefined, /^trunk did not pass yet/],
    [untested, "trunk was not tested", /^trunk was not tested/],
    [broken, "trunk is broken", /^trunk is broken/],
  ];
  for (const [state, label, hold] of cases) {
    const health = main(state);
    const red = redOf(health);
    assert.equal(red && healthLabel(health, red), label);
    const reason = holdsMerges(health);
    if (hold) assert.match(reason!, hold);
    else assert.equal(reason, undefined, state.kind);
  }
});

const launch = (
  n: number,
  minutes: number,
  more: Partial<Assignment> = {},
): Assignment => ({
  ...{ requestId: uuid(n), projectId: uuid(1), orchestrator: "paseo" },
  ...{ profile: "auto", provider: "codex", repair: "c".repeat(40) },
  ...{ createdAt: ago(minutes), status: "started", agentId: "agent" + n },
  ...more,
});
const agent = (n: number, status: "running" | "done") => ({
  ...{ id: "agent" + n, title: "Fix main", provider: "codex", status },
  ...{ orchestrator: "paseo" as const, canStop: true, canOpen: false },
  updatedAt: ago(20),
});
const pull = (n: number) => ({
  ...{ number: 7, branch: launchBranch(uuid(n)), isCrossRepository: false },
  url: "https://github.com/example/app/pull/7",
});
const run = (n: number, state: ShownRun["state"]) => ({ id: uuid(n), state });
const projects = [
  { id: uuid(1), repository: "example/app" },
  { id: uuid(2), repository: "example/other" },
] as unknown as NonNullable<Parameters<typeof repairOf>[1]["projects"]>;

type Work = Partial<Parameters<typeof repairOf>[1]>;

const found = (work: Work, state: HealthState = broken) => {
  const repair = repairOf(main(state), {
    ...{ agents: [], assignments: [], errors: {}, prs: [], projects },
    ...work,
  });
  return repair && [repair.launch.requestId, repair.state, repair.pull?.number];
};

test("A repair goes on while its agent or its workflow works, then while its pull request is open", () => {
  const assignments = [launch(3, 40)];
  const done = { assignments, agents: [agent(3, "done")] };
  assert.deepEqual(found({ assignments, agents: [agent(3, "running")] }), [
    ...[uuid(3), "working", undefined],
  ]);
  assert.equal(found(done), undefined);
  assert.deepEqual(found({ ...done, prs: [pull(3)] }), [uuid(3), "open", 7]);
  const reviewing = run(3, { kind: "waiting", step: "review" });
  assert.deepEqual(
    found({ ...done, prs: [pull(3)], workflows: { runs: [reviewing] } }),
    [uuid(3), "working", 7],
  );
  const ready = run(3, { kind: "ready", at: ago(20) });
  assert.deepEqual(
    found({ ...done, prs: [pull(3)], workflows: { runs: [ready] } }),
    [uuid(3), "open", 7],
  );
});

test("Nothing else is a repair of this branch", () => {
  const agents = [agent(3, "running")];
  for (const [why, more] of Object.entries({
    "A launch without a repair": { repair: undefined },
    "One that did not start": { status: "failed" },
    "One from before it broke": { createdAt: ago(200) },
    "One of another repository": { projectId: uuid(2) },
  } satisfies Record<string, Partial<Assignment>>))
    assert.equal(
      found({ agents, assignments: [launch(3, 40, more)] }),
      undefined,
      why,
    );
  const done = {
    ...{ assignments: [launch(3, 40)], agents: [agent(3, "done")] },
  };
  for (const other of [
    { ...pull(3), isCrossRepository: true },
    { ...pull(3), url: "https://github.com/example/other/pull/7" },
    pull(4),
  ])
    assert.equal(found({ ...done, prs: [other] }), undefined);
  const working = { assignments: [launch(3, 40)], agents };
  assert.equal(found(working, { kind: "passed" }), undefined);
  assert.ok(found(working, untested));
});

test("The latest repair counts first, and one that ended hides no other", () => {
  const assignments = [launch(3, 60), launch(4, 30)];
  assert.deepEqual(
    found({
      assignments,
      agents: [agent(3, "running"), agent(4, "running")],
    }),
    [uuid(4), "working", undefined],
  );
  assert.deepEqual(
    found({ assignments, agents: [agent(3, "running"), agent(4, "done")] }),
    [uuid(3), "working", undefined],
  );
});
