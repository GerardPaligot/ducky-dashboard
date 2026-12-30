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
import { sourcesOf } from "../../server/sources/sources.fixture.ts";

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

test("A branch whose latest commit passed is well, and costs one question", async (t) => {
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
  assert.deepEqual(g.asked, ["latest"]);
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

const pullRequest = { event: "pull_request" };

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

test("A commit that only its pull request tested does not hide the red one before it", async (t) => {
  // More of them than Ducky reads at once.
  const own = [1, 2, 3, 4, 5, 6, 7].map((n) => ({
    ...{ id: "0" + n, at: 30 + n },
    checks: [job("Tests", "SUCCESS", pullRequest)],
  }));
  const { g, readHealth } = world(t, [
    ...own,
    { id: "b", at: 40, checks: [red()] },
    { id: "a", at: 60, checks: green },
  ]);
  const { state } = schema.parse(await readHealth(app));
  assert.ok(state.kind === "untested");
  assert.equal(state.since.commit, sha("b"));
  // The same commit is no end for the red one after it.
  g.commits.unshift({ id: "d", at: 10, checks: [red()] });
  const after = schema.parse(await readHealth(app, "fresh")).state;
  assert.ok(after.kind === "broken");
  assert.equal(after.since.commit, sha("b"));
  assert.equal(after.green, sha("a"));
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
});

test("A commit where CI skipped everything leaves the branch as it was", async (t) => {
  const skipped = { at: 5, checks: [job("Tests", "SKIPPED")] };
  const { readHealth } = world(t, [
    { id: "d", ...skipped },
    { id: "c", ...skipped },
    { id: "b", at: 30, checks: [red()] },
    { id: "a", at: 60, checks: green },
  ]);
  const { commit, state, url } = schema.parse(await readHealth(app));
  t.mock.timers.reset();
  assert.ok(state.kind === "broken");
  // The checks that failed are on this one.
  assert.deepEqual([commit, state.since.commit], [sha("b"), sha("b")]);
  assert.ok(url.includes(sha("b")));
  for (const [before, kind] of [
    [{ checks: green }, "passed"],
    [{ checks: [refused()] }, "untested"],
    [{ checks: [running()] }, "running"],
  ] as const)
    assert.equal(
      await kindOf(t, [
        { id: "b", ...skipped },
        { id: "a", at: 60, checks: [...before.checks] },
      ]),
      kind,
    );
  assert.equal(await kindOf(t, [{ id: "a", ...skipped }]), "passed");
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

const manyRed = (count: number): Commit[] =>
  Array.from({ length: count }, (_, i) => ({
    ...{ id: String(count - i).padStart(2, "0"), at: 10 + i * 10 },
    ...{ by: "Owner", checks: [red()] },
  }));

test("The first bad commit is found behind many others, and those cost nothing again", async (t) => {
  const { g, readHealth } = world(t, [
    ...manyRed(40),
    { id: "a", at: 900, checks: green },
  ]);
  const { state } = schema.parse(await readHealth(app));
  assert.ok(state.kind === "broken");
  assert.deepEqual([state.since.commit, state.green], [sha("01"), sha("a")]);
  assert.equal(state.since.orEarlier, undefined);
  // Five older commits, then twenty at a time.
  assert.deepEqual(g.asked.splice(0), [
    "latest",
    "history",
    ...Array(3).fill("checks"),
  ]);
  assert.deepEqual(await readHealth(app, "fresh"), {
    ...(await readHealth(app)),
  });
  assert.deepEqual(g.asked.splice(0), ["latest", "history"]);
  // Somebody ran the checks of an older one again, and they passed.
  g.commits[3].checks = green;
  const now = schema.parse(await readHealth(app, "fresh")).state;
  assert.ok(now.kind === "broken");
  assert.equal(now.since.commit, sha("38"));
  assert.deepEqual(g.asked.splice(0), ["latest", "history", "checks"]);
});

test("Without a commit that passed, the first bad one can be older than the list", async (t) => {
  const { g, readHealth } = world(t, manyRed(3));
  const since = async () => {
    const { state } = schema.parse(await readHealth(app, "fresh"));
    assert.ok(state.kind === "broken");
    return [state.since.commit, state.since.orEarlier, state.since.mine];
  };
  assert.deepEqual(await since(), [sha("01"), undefined, true]);
  g.cut = true;
  // Nobody knows whose change broke it, so nobody is told that it is theirs.
  assert.deepEqual(await since(), [sha("01"), true, undefined]);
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
  // The first failure says so, and is no problem of the pull requests.
  const first = await page();
  assert.deepEqual(first.health, []);
  assert.match(first.errors.health!, /default branch of example\/app/);
  assert.doesNotMatch(first.errors.health!, /private/);
  assert.equal(first.errors.github, undefined);
  g.down = false;
  pass(1);
  // A page does not wait for a source that failed. The next one has the answer.
  await page();
  const second = await page();
  const [known] = second.health;
  assert.equal(known.state.kind, "broken");
  assert.equal(second.errors.health, undefined);
  g.down = true;
  for (const _ of [1, 2, 3]) {
    pass(3);
    await page();
  }
  const { health, errors } = await page();
  assert.deepEqual(health, [{ ...known, late: true }]);
  assert.deepEqual([errors.github, errors.health], [undefined, undefined]);
  // A decision gets the failure instead.
  await assert.rejects(readHealth(app));
  g.down = false;
  g.commits = [{ id: "b", at: 1, checks: green }];
  pass(1);
  await page();
  const [now] = (await page()).health;
  assert.deepEqual([now.state.kind, now.late], ["passed", undefined]);
});

test("A branch that passed is read again only when it changed, after ten minutes and after a merge", async (t) => {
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
  assert.equal(await look(), 1);
  for (let i = 0; i < 4; i++) {
    pass(2);
    assert.equal(await look(), 0);
  }
  pass(2);
  assert.equal(await look(), 1);
  // The list of pull requests says it, and the branch is read at once.
  g.commits = [{ id: "b", at: 0, checks: green }, ...g.commits];
  pass(2);
  assert.equal(await look(), 1);
  pass(2);
  assert.equal(await look(), 0);
  settleMerge("https://github.com/example/app/pull/3", []);
  assert.equal(await look(), 1);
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

test("When GitHub refuses only some of the runs, the owner hears it and tries those again", async (t) => {
  const { g, page, rerunChecks } = world(t, [
    {
      ...{ id: "b", at: 20 },
      checks: [refused("", { run: 11 }), refused("", { run: 12, workflow: 2 })],
    },
  ]);
  g.rerun = (run) => {
    if (run.includes("12")) throw Error("private");
  };
  await assert.rejects(rerunChecks(app, sha("b")), (error: Error) => {
    assert.match(error.message, /did not confirm 1 of the 2 runs/);
    assert.doesNotMatch(error.message, /private/);
    return true;
  });
  const { state } = (await page()).health[0];
  assert.ok(state.kind === "untested" && state.rerun);
  g.rerun = undefined;
  g.reruns = [];
  await rerunChecks(app, sha("b"));
  assert.deepEqual(g.reruns, ["repos/example/app/actions/runs/12/rerun"]);
  assert.equal((await page()).health[0].state.kind, "running");
});

test("The checks of a commit run again only when GitHub allows it", async (t) => {
  const { g, page, rerunChecks } = world(t, [
    { id: "b", at: 20, checks: [refused()] },
  ]);
  const refusedWith =
    (status: number) => (error: Error & { status?: number }) =>
      error.status === status && !error.message.includes("private");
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
