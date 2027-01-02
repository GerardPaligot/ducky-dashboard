import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { launchBranch } from "../shared/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { agentOn } from "../shared/places.ts";
import { type Split } from "../shared/schema/splits.ts";
import { pullsOfWork, withSubTasks } from "./work-pulls.ts";

const taskId = "example/app#1";
const url = (number: number) => `https://github.com/example/app/pull/${number}`;
const project = { id: "p", repository: "example/app" } as DuckyProject;

type Given = Parameters<typeof pullsOfWork>;

// What Ducky and GitHub know, in plain data. `at` has the pull requests of each branch.
function setup() {
  const known = {
    runs: [] as object[],
    launches: [] as object[],
    names: {} as Record<string, object>,
    agents: [] as object[],
    // What the tools list now, which can be more than the page shows.
    listed: [] as object[],
    errors: [] as string[],
    away: [] as object[],
    past: {} as Record<string, string[]>,
    linked: [] as string[],
    prs: [] as object[],
    at: {} as Record<string, number[]>,
    down: false,
  };
  const ducky = {
    branches: { of: (id: string) => known.names[id] },
    everyTool: async () => ({
      ...{ agents: known.listed, errors: known.errors, away: known.away },
    }),
    progress: { knownPulls: () => new Map(Object.entries(known.past)) },
    projects: { assignments: () => known.launches },
    workflows: { ofTask: () => known.runs },
    services: {
      linkedPulls: async () => known.linked,
      readOutcomes: (_: string, wanted: (string | number)[], late: string) => {
        assert.equal(late, "fresh");
        return new Map(
          wanted.map((item) => [
            item,
            known.down
              ? Promise.reject(Error("private"))
              : Promise.resolve(
                  (typeof item === "number"
                    ? [item]
                    : (known.at[item] ?? [])
                  ).map((number) => ({ url: url(number) })),
                ),
          ]),
        );
      },
    },
  } as unknown as Given[0];
  const read = async (more: Partial<DuckyProject> = {}) =>
    (
      await pullsOfWork(ducky, { ...project, ...more }, taskId, {
        ...{ agents: known.agents, prs: known.prs, tasks: [] },
      } as unknown as Given[3])
    ).map((found) => Number(found.split("/").at(-1)));
  return { known, read };
}

const launch = (requestId: string, more: object = {}) => ({
  ...{ requestId, status: "started", taskId, ...more },
});

test("Work without a pull request has none, and nothing fails", async () => {
  const { known, read } = setup();
  assert.deepEqual(await read(), []);
  known.launches = [launch("a", { agentId: "gone" })];
  assert.deepEqual(await read(), []);
});

test("Each place that can name a pull request of the work counts", async () => {
  type Known = ReturnType<typeof setup>["known"];
  const cases: Record<string, (known: Known) => void> = {
    "a dismissed run": (k) => {
      k.runs = [{ id: "r", dismissed: true, pull: { url: url(3) } }];
    },
    "the number of a launch": (k) => {
      k.launches = [launch("a", { prNumber: 3, worktreeId: "w" })];
    },
    "a launch of a run": (k) => {
      k.runs = [{ id: "r" }];
      k.launches = [launch("a", { taskId: undefined, workflow: "r" })];
      k.at[launchBranch("a")] = [3];
    },
    "a launch that began a run": (k) => {
      k.runs = [{ id: "r" }];
      k.launches = [launch("r", { taskId: undefined, prNumber: 3 })];
    },
    "the branch of the launch before it": (k) => {
      k.launches = [launch("b", { branchOf: "a" })];
      k.at[launchBranch("a")] = [3];
    },
    "a branch that got another name": (k) => {
      k.launches = [launch("a")];
      k.names.a = { local: "ducky/a-2", remote: "add-map", pulls: [] };
      k.at["add-map"] = [3];
    },
    "a pull request that is proven to be its own": (k) => {
      k.launches = [launch("a")];
      k.names.a = { local: "ducky/a", pulls: [3] };
    },
    "an agent in an existing worktree": (k) => {
      k.launches = [launch("a", { worktreeId: "w", agentId: "one" })];
      k.agents = k.listed = [{ id: "one", branch: "older-work" }];
      k.at["older-work"] = [3];
    },
    "what an agent opened before": (k) => {
      k.launches = [launch("a", { worktreeId: "w", agentId: "one" })];
      k.past.one = [url(3)];
    },
    "a closed one that only the service links": (k) => {
      k.linked = [url(3)];
    },
    "an open one that names the task": (k) => {
      k.prs = [{ number: 3, url: url(3), taskIds: [taskId] }];
    },
  };
  for (const [name, set] of Object.entries(cases)) {
    const { known, read } = setup();
    set(known);
    assert.deepEqual(await read(), [3], name);
  }
  const { known, read } = setup();
  // Two places name the same one, and a start that failed has none.
  known.linked = [url(3).toUpperCase().replace("HTTPS", "https"), url(4)];
  known.launches = [
    launch("a", { prNumber: 4 }),
    launch("b", { prNumber: 5, status: "failed" }),
    launch("c", { prNumber: 6, taskId: "example/app#2" }),
    // These two did not make a branch of their own.
    launch("d", { existingAgentId: "one" }),
    launch("e", { worktreeId: "w" }),
  ];
  known.at = { [launchBranch("d")]: [7], [launchBranch("e")]: [8] };
  assert.deepEqual(await read(), [3, 4]);
});

test("The pull requests from a shared branch are not the work", async () => {
  const { known, read } = setup();
  known.launches = [launch("a", { worktreeId: "w", agentId: "one" })];
  known.agents = known.listed = [{ id: "one", branch: "main" }];
  known.at.main = [9];
  assert.deepEqual(await read(), []);
});

test("A read that fails gives no answer", async () => {
  const silent = setup();
  silent.known.launches = [launch("a", { agentId: "one" })];
  silent.known.errors = ["orca"];
  await assert.rejects(silent.read(), /could not read every agent/);
  // The page does not have its branch.
  silent.known.errors = [];
  silent.known.listed = [{ id: "one" }];
  await assert.rejects(silent.read(), /could not read every agent/);

  // Its computer does not answer.
  const computer = "computer-0000000a";
  const away = setup();
  away.known.launches = [launch("a", { agentId: agentOn(computer, "one") })];
  away.known.away = [{ computer, tool: "orca" }];
  await assert.rejects(away.read(), /could not read every agent/);

  const down = setup();
  down.known.launches = [launch("a")];
  down.known.down = true;
  await assert.rejects(down.read());
});

test("A project without a code service reads nothing", async () => {
  const { known, read } = setup();
  known.launches = [launch("a", { prNumber: 3 })];
  assert.deepEqual(await read({ repository: "folder:/app" }), []);
});

test("The sub tasks of a split count, also those of a sub task that was split", () => {
  const split = (taskId: string, ...parts: (string | undefined)[]) => ({
    ...{ taskId, parts: parts.map((id) => ({ taskId: id })) },
  });
  const all = [split("3", "5"), split("1", "2", "3", undefined), split("8")];
  const splits = { list: () => all as unknown as Split[] };
  assert.deepEqual(withSubTasks({ splits }, ["1"]), ["1", "2", "3", "5"]);
  assert.deepEqual(withSubTasks({ splits }, ["8", "9"]), ["8", "9"]);
});
