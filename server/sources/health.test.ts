import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { health as schema } from "../../shared/schema/health.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  branch,
  job,
  minute,
  queued,
  red,
  refused,
  running,
  sha,
  type Commit,
} from "./health.fixture.ts";
import { sourcesOf } from "./sources.fixture.ts";

const app = "example/app";
const green = [job("Tests")];
const projects: Pick<DuckyProject, "tasks" | "repository">[] = [
  { tasks: { tracker: "github" }, repository: app },
];

function world(t: TestContext, commits: Commit[], me?: string) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const g = branch(commits, me);
  const sources = sourcesOf(g.read);
  return {
    ...{ g, ...sources },
    pass: (minutes: number) => t.mock.timers.tick(minutes * minute),
    // As the page gets it.
    async page() {
      const { health, errors } = await sources.readSources([], undefined, [
        ...projects,
      ]);
      await sources.arrived();
      return { health: health!.map((h) => schema.parse(h)), errors };
    },
  };
}

async function stateOf(t: TestContext, commits: Commit[], me?: string) {
  const { readHealth } = world(t, commits, me);
  const health = schema.parse(await readHealth(app));
  t.mock.timers.reset();
  return health.state;
}

const kindOf = async (...given: Parameters<typeof stateOf>) => {
  const state = await stateOf(...given);
  return state.kind === "running" && state.red ? "running red" : state.kind;
};

test("A branch whose latest commit passed is well, and costs two questions", async (t) => {
  const { g, readHealth } = world(t, [
    { id: "b", at: 30, checks: [job("Tests"), job("Deploy", "SKIPPED")] },
    { id: "a", at: 60, checks: [red()] },
  ]);
  const health = schema.parse(await readHealth(app));
  assert.deepEqual(
    [health.state, health.commit, health.branch, health.url],
    [
      { kind: "passed" },
      sha("b"),
      "main",
      `https://github.com/example/app/commit/${sha("b")}/checks`,
    ],
  );
  assert.deepEqual(g.asked, ["history", "checks"]);
});

test("A red commit after another red one names the first of them", async (t) => {
  const state = await stateOf(t, [
    {
      id: "d",
      at: 5,
      pull: { number: 4 },
      checks: [red("Lint"), job("Tests")],
    },
    { id: "c", at: 20, pull: { number: 3 }, checks: [red()] },
    {
      id: "b",
      at: 40,
      pull: { number: 2, title: "Break\nit" },
      checks: [red()],
    },
    { id: "a", at: 60, pull: { number: 1 }, checks: green },
    { id: "0", at: 80, checks: [red()] },
  ]);
  assert.ok(state.kind === "broken");
  assert.deepEqual(
    { ...state.since, at: undefined },
    {
      ...{ commit: sha("b"), at: undefined, number: 2, title: "Break it" },
      ...{ url: "https://github.com/example/app/pull/2", mine: true },
    },
  );
  assert.equal(state.green, sha("a"));
  assert.deepEqual(
    state.checks.map((c) => c.name),
    ["Lint"],
  );
});

test("A green commit after a red one ends it, and one that runs does not", async (t) => {
  const before = { id: "a", at: 60, checks: [red()] };
  assert.equal(
    await kindOf(t, [{ id: "b", at: 9, checks: green }, before]),
    "passed",
  );
  assert.equal(
    await kindOf(t, [{ id: "b", at: 9, checks: [running()] }, before]),
    "running red",
  );
  assert.equal(
    await kindOf(t, [
      { id: "b", at: 9, checks: [running()] },
      { id: "a", at: 60, checks: green },
      { id: "0", at: 80, checks: [red()] },
    ]),
    "running",
  );
});

test("One failed check is enough, while the others still run", async (t) => {
  assert.equal(
    await kindOf(t, [{ id: "a", at: 1, checks: [running("Build"), red()] }]),
    "broken",
  );
});

test("Checks that GitHub refused to start are no failure of the code", async (t) => {
  const note = "The job was not started.\u0007\n" + "x".repeat(400);
  const commits = (at: number): Commit[] => [
    { id: "b", at, checks: [refused(note), refused(note, { run: 1, id: 9 })] },
    { id: "a", at: 600, checks: green },
  ];
  assert.equal(await kindOf(t, commits(9)), "running");
  const state = await stateOf(t, commits(10));
  assert.ok(state.kind === "untested");
  assert.equal(state.since.commit, sha("b"));
  assert.ok(state.reason!.startsWith("The job was not started. xxx"));
  assert.equal(state.reason!.length, 300);
  assert.equal(state.rerun, true);
  // Some of the checks passed, but not all were done.
  assert.equal(
    await kindOf(t, [{ id: "b", at: 20, checks: [job("Lint"), refused()] }]),
    "untested",
  );
});

test("A failed report that a step made is a failure, also without steps", async (t) => {
  assert.equal(
    await kindOf(t, [
      {
        id: "a",
        at: 20,
        checks: [
          red("Report", {
            details: "https://github.com/example/app/runs/1",
            steps: 0,
          }),
        ],
      },
    ]),
    "broken",
  );
});

test("Checks that stay in the queue are not tested after ten minutes", async (t) => {
  const waiting = (at: number, more = {}): Commit[] => [
    { id: "b", at, checks: [queued(more)] },
    { id: "a", at: 600, checks: green },
  ];
  assert.equal(await kindOf(t, waiting(9)), "running");
  const state = await stateOf(t, waiting(10));
  assert.ok(state.kind === "untested");
  assert.equal(state.reason, "No computer took the checks.");
  // Nothing ended, so there is nothing to run again.
  assert.equal(state.rerun, undefined);
  // GitHub created the checks later than the merge.
  assert.equal(await kindOf(t, waiting(30, { created: 5 })), "running");
  // The job before it ended a moment ago.
  assert.equal(
    await kindOf(t, [
      {
        ...{ id: "a", at: 30 },
        checks: [job("Build", "SUCCESS", { completed: 1 }), queued()],
      },
    ]),
    "running",
  );
});

test("The time between two jobs of a workflow is not a success", async (t) => {
  assert.equal(
    await kindOf(t, [
      {
        ...{ id: "a", at: 20 },
        checks: [job("Build", "SUCCESS", { suite: "IN_PROGRESS" })],
      },
    ]),
    "running",
  );
});

test("A check that a newer commit cancelled says nothing", async (t) => {
  const cancelled = [job("Tests", "CANCELLED"), job("Lint")];
  const state = await stateOf(t, [
    { id: "d", at: 5, checks: [red()] },
    { id: "c", at: 6, checks: cancelled },
    { id: "b", at: 40, checks: [red()] },
    { id: "a", at: 60, checks: green },
  ]);
  assert.ok(state.kind === "broken");
  assert.equal(state.since.commit, sha("b"));
  assert.equal(
    await kindOf(t, [
      { id: "b", at: 5, checks: [running()] },
      { id: "a", at: 6, checks: cancelled },
      { id: "0", at: 60, checks: green },
    ]),
    "running",
  );
  // Nothing came after it.
  const last = await stateOf(t, [{ id: "a", at: 20, checks: cancelled }]);
  assert.ok(last.kind === "untested");
  assert.equal(last.rerun, true);
});

test("Every workflow of a repository counts, each with its latest attempt", async (t) => {
  const two = (first: string, second: string) => [
    job("Tests", first, { workflow: 1, run: 1 }),
    job("Tests", second, { workflow: 2, run: 2 }),
  ];
  assert.equal(
    await kindOf(t, [{ id: "a", at: 20, checks: two("SUCCESS", "FAILURE") }]),
    "broken",
  );
  assert.equal(
    await kindOf(t, [{ id: "a", at: 20, checks: two("SUCCESS", "SUCCESS") }]),
    "passed",
  );
  assert.equal(
    await kindOf(t, [
      { id: "a", at: 20, checks: [job("Tests"), red("Tests", { id: 0 })] },
    ]),
    "passed",
  );
});

test("The checks of a pull request say nothing about the branch", async (t) => {
  assert.equal(
    await kindOf(t, [
      { id: "a", at: 20, checks: [red("Tests", { event: "pull_request" })] },
    ]),
    "none",
  );
  assert.equal(
    await kindOf(t, [
      {
        ...{ id: "a", at: 20 },
        checks: [red("Tests", { event: "pull_request" }), job("Tests")],
      },
    ]),
    "passed",
  );
});

test("Another CI service counts too", async (t) => {
  const at = 30;
  const context = "ci/build";
  const state = await stateOf(t, [
    {
      ...{ id: "a", at },
      checks: [
        { context, state: "FAILURE", url: "https://ci.example.com/1" },
        job("Lint"),
      ],
    },
  ]);
  assert.ok(state.kind === "broken");
  // Only a link to GitHub reaches the page.
  assert.deepEqual(state.checks, [{ name: context, url: undefined }]);
  assert.equal(
    await kindOf(t, [{ id: "a", at, checks: [{ context, state: "PENDING" }] }]),
    "running",
  );
  assert.equal(
    await kindOf(t, [{ id: "a", at, checks: [{ context, state: "SUCCESS" }] }]),
    "passed",
  );
});

test("A repository without CI shows nothing", async (t) => {
  assert.equal(
    await kindOf(t, [
      { id: "b", at: 90 },
      { id: "a", at: 99 },
    ]),
    "none",
  );
  const { g, readHealth, page } = world(t, []);
  g.branch = undefined;
  assert.equal(await readHealth(app), undefined);
  assert.deepEqual((await page()).health, []);
});

test("A commit where no check started is not tested, if the branch has a CI", async (t) => {
  const commits = (at: number): Commit[] => [
    { id: "c", at },
    { id: "b", at: 40 },
    { id: "a", at: 60, checks: green },
  ];
  assert.equal(await kindOf(t, commits(9)), "running");
  const state = await stateOf(t, commits(10));
  assert.ok(state.kind === "untested");
  assert.equal(state.since.commit, sha("c"));
  assert.equal(state.reason, "No check started.");
  // CI chose to skip everything, which is an answer.
  assert.equal(
    await kindOf(t, [
      { id: "b", at: 30, checks: [job("Tests", "SKIPPED")] },
      { id: "a", at: 60, checks: [red()] },
    ]),
    "passed",
  );
});

test("A branch that was not tested since a failure says so since that failure", async (t) => {
  const state = await stateOf(t, [
    { id: "c", at: 20, checks: [refused()] },
    { id: "b", at: 40, checks: [red()] },
    { id: "a", at: 60, checks: green },
  ]);
  assert.ok(state.kind === "untested");
  assert.equal(state.since.commit, sha("b"));
});

test("The commits of a merged branch say nothing about the default branch", async (t) => {
  const state = await stateOf(t, [
    { id: "c", at: 20, pull: { number: 3 }, checks: [red()] },
    { id: "b", at: 21, merged: true, checks: [red()] },
    { id: "a", at: 60, checks: green },
  ]);
  assert.ok(state.kind === "broken");
  assert.equal(state.since.commit, sha("c"));
});

test("Ducky knows whose merge broke it, or whose commit", async (t) => {
  const since = async (commit: Partial<Commit>) => {
    const state = await stateOf(t, [
      { id: "a", at: 20, checks: [red()], ...commit },
    ]);
    assert.ok(state.kind === "broken");
    return [state.since.mine, state.since.number, state.since.url];
  };
  const pull = "https://github.com/example/app/pull/3";
  const commit = "https://github.com/example/app/commit/" + sha("a");
  assert.deepEqual(await since({ pull: { number: 3, by: "owner" } }), [
    ...[true, 3, pull],
  ]);
  assert.deepEqual(
    await since({ pull: { number: 3, by: "Colleague" }, by: "Owner" }),
    [false, 3, pull],
  );
  assert.deepEqual(await since({ by: "Owner" }), [true, undefined, commit]);
  assert.deepEqual(await since({}), [undefined, undefined, commit]);
  // It also goes to another branch with that pull request.
  assert.deepEqual(
    await since({ pull: { number: 3, base: "release" }, by: "Owner" }),
    [true, undefined, commit],
  );
});

test("Checks that do not fit in one answer are never a success or a failure", async (t) => {
  const { g, readHealth } = world(t, [
    { id: "a", at: 20, checks: [running()] },
  ]);
  g.more = 100;
  await assert.rejects(readHealth(app));
});

test("Without an answer, the page keeps the last one and says that it is late", async (t) => {
  const { g, page, pass, readHealth } = world(t, [
    { id: "a", at: 20, checks: [red()] },
  ]);
  g.down = true;
  // The first failure shows nothing, and is no problem of the pull requests.
  const first = await page();
  assert.deepEqual(first, { health: [], errors: first.errors });
  assert.equal(first.errors.github, undefined);
  g.down = false;
  pass(1);
  const [known] = (await page()).health;
  assert.equal(known.state.kind, "broken");
  g.down = true;
  for (const _ of [1, 2, 3]) {
    pass(3);
    await page();
  }
  const { health, errors } = await page();
  assert.deepEqual(health, [{ ...known, late: true }]);
  assert.equal(errors.github, undefined);
  // A decision gets the failure instead.
  await assert.rejects(readHealth(app));
  g.down = false;
  g.commits = [{ id: "b", at: 1, checks: green }];
  pass(1);
  await page();
  const [now] = (await page()).health;
  assert.deepEqual([now.state.kind, now.late], ["passed", undefined]);
});

test("GitHub is asked every two minutes, once for each repository, and after a merge", async (t) => {
  const { g, pass, readSources, settleMerge, arrived } = world(t, [
    { id: "a", at: 20, checks: green },
  ]);
  const look = async () => {
    await readSources([], undefined, [
      ...projects,
      { tasks: { tracker: "github" }, repository: "Example/App" },
    ]);
    await arrived();
    return g.asked.splice(0).length;
  };
  assert.equal(await look(), 2);
  pass(1);
  assert.equal(await look(), 0);
  pass(1);
  assert.equal(await look(), 2);
  settleMerge("https://github.com/example/app/pull/3", []);
  assert.equal(await look(), 2);
});

test("Two clicks run the checks again once, and the page shows them as running", async (t) => {
  const refusals = [
    refused("", { run: 11 }),
    refused("", { run: 12, workflow: 2 }),
  ];
  const { g, page, pass, rerunChecks } = world(t, [
    {
      id: "b",
      at: 20,
      checks: [...refusals, job("Lint", "SUCCESS", { run: 13 })],
    },
    { id: "a", at: 60, checks: green },
  ]);
  await rerunChecks(app, sha("b"));
  await rerunChecks(app, sha("b"));
  assert.deepEqual(g.reruns, [
    "repos/example/app/actions/runs/11/rerun",
    "repos/example/app/actions/runs/12/rerun",
  ]);
  // GitHub still gives its old answer.
  assert.deepEqual((await page()).health[0].state, {
    ...{ kind: "running", red: true },
  });
  pass(10);
  await page();
  assert.equal((await page()).health[0].state.kind, "untested");
});

test("The checks of a commit run again only when GitHub allows it", async (t) => {
  const { g, page, rerunChecks } = world(t, [
    { id: "b", at: 20, checks: [refused()] },
  ]);
  const refusedWith = (status: number) => (error: { status?: number }) =>
    error.status === status;
  await assert.rejects(rerunChecks(app, sha("a")), refusedWith(409));
  g.permission = "READ";
  await assert.rejects(rerunChecks(app, sha("b")), refusedWith(409));
  g.permission = "WRITE";
  g.commits[0].checks = [red()];
  await assert.rejects(rerunChecks(app, sha("b")), refusedWith(409));
  g.commits[0] = { id: "b", at: 31 * 24 * 60, checks: [refused()] };
  await assert.rejects(rerunChecks(app, sha("b")), refusedWith(409));
  assert.deepEqual(g.reruns, []);
  g.down = true;
  await assert.rejects(rerunChecks(app, sha("b")), refusedWith(502));
  g.down = false;
  g.commits[0].at = 20;
  // A lost answer is not a success, so the owner can try again.
  g.rerun = () => {
    throw Error("private");
  };
  await assert.rejects(rerunChecks(app, sha("b")), refusedWith(502));
  assert.equal((await page()).health[0].state.kind, "untested");
  g.rerun = undefined;
  await rerunChecks(app, sha("b"));
  assert.equal(g.reruns.length, 2);
});
