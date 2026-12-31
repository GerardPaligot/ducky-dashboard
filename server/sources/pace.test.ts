import "../../testing/setup.ts";
import "../fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { hub } from "../../services/github/hub.fixture.ts";
import { createSources } from "./sources.ts";
import { guard } from "./guard.ts";
import { createLimits } from "./limits.ts";
import { createPace } from "./pace.ts";
import { createFailureLog } from "./problems.ts";

const app = "example/app";
const other = "example/other";
const linked = (repository: string) => ({
  tasks: { tracker: "github" as const },
  repository,
});

// Two projects, and an overview that asks for them every 15 seconds.
function world(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 10) });
  const github = hub();
  github.add(app, 5, 30);
  github.add(other, 5, 30);
  const limits = createLimits();
  const log = createFailureLog(() => {});
  const sources = createSources(guard(github.run, log, limits), log, limits);
  const now = { working: [] as string[], waiting: [] as string[] };
  const refresh = async () => {
    sources.pace.follow(now);
    const data = await sources.readSources([], undefined, [
      linked(app),
      linked(other),
    ]);
    await sources.arrived();
    return data;
  };
  return {
    ...{ github, now, limits, refresh, sources },
    pass: (seconds: number) => t.mock.timers.tick(seconds * 1000),
    // How often the pull requests of a repository, or its issues, are read in so many
    // minutes.
    async reads(
      repository: string,
      minutes: number,
      each = () => {},
      question = "Pulls",
    ) {
      const before = github.uses.length;
      for (let i = 0; i < minutes * 4; i++) {
        t.mock.timers.tick(15_000);
        each();
        const { errors, prs } = await refresh();
        assert.deepEqual(errors, {});
        assert.equal(prs.length, 6);
      }
      return github.uses
        .slice(before)
        .filter((u) => u.question === question && u.repository === repository)
        .length;
    },
  };
}

test("The pull requests of a quiet project are read every minute, and its issues every 5 minutes", async (t) => {
  const { github, now, reads, refresh, sources } = world(t);
  now.working = [app];
  await refresh();
  const before = github.uses.length;
  const look = () => {
    // What became of a pull request, and whether a branch is on GitHub.
    for (const name of [app, other]) {
      void sources.readOutcomes(name, [200]);
      void sources.readBranch(name, "topic-0", "a".repeat(40));
    }
  };
  assert.equal(await reads(other, 20, look), 20);
  const count = (repository: string, question: string) =>
    github.uses
      .slice(before)
      .filter((u) => u.repository === repository && u.question === question)
      .length;
  const ofBoth = (question: string) =>
    [app, other].map((r) => count(r, question));
  assert.deepEqual(ofBoth("Pulls"), [20, 20]);
  assert.deepEqual(ofBoth("Issues"), [4, 4]);
  assert.deepEqual(ofBoth("Outcomes"), [20, 20]);
  assert.deepEqual(ofBoth("Branch"), [20, 4]);
});

test("The issues are read every minute while the page of their project is open", async (t) => {
  const { github, reads, refresh, sources } = world(t);
  const open = () => sources.pace.opened(app.toUpperCase());
  await refresh();
  assert.equal(await reads(app, 20, open, "Issues"), 20);
  assert.equal(await reads(other, 20, open, "Issues"), 4);
  // The page closes.
  await reads(app, 1);
  assert.equal(await reads(app, 20, undefined, "Issues"), 4);
  github.hour.left = 1400;
  await reads(app, 2, open);
  assert.equal(await reads(app, 10, open, "Issues"), 5);
  github.hour.left = 400;
  await reads(app, 3, open);
  assert.equal(await reads(app, 5, open, "Issues"), 0);
});

test("A quiet project that opens shows its last data at once, and is read again", async (t) => {
  const { github, pass, refresh, sources } = world(t);
  await refresh();
  // With few points, some minutes pass between two reads.
  github.hour.left = 1400;
  pass(61);
  await refresh();
  const readAt = sources.pullsReadAt(other)!;
  pass(240);
  await refresh();
  assert.equal(sources.pullsReadAt(other), readAt);
  github.open(other, "new", "c".repeat(40));
  const open = () =>
    sources.readProjectSources(
      { tracker: "github" },
      other,
      [],
      undefined,
      true,
    );
  sources.pace.opened(other);
  assert.equal((await open()).prs.length, 5);
  await sources.arrived();
  assert.equal(sources.pullsReadAt(other), readAt + 240_000);
  assert.equal((await open()).prs.length, 6);
});

test("Few points slow down only what nobody waits for, until the hour starts again", async (t) => {
  const { github, now, pass, limits, reads, refresh, sources } = world(t);
  const open = () => sources.pace.opened(app);
  await refresh();
  github.hour.left = 1400;
  now.waiting = [other.toUpperCase()];
  await reads(app, 2, open);
  assert.equal(limits.level(), "saving");
  assert.equal(await reads(app, 20, open), 10);
  assert.equal(await reads(other, 4, open), 4);
  now.waiting = [];
  assert.ok((await reads(other, 15, open)) <= 1);

  github.hour.left = 400;
  now.waiting = [other];
  await reads(other, 2, open);
  assert.equal(limits.level(), "reserve");
  assert.equal(await reads(app, 5, open), 0);
  assert.equal(await reads(other, 5, open), 5);
  // A click of the owner is work too.
  const before = github.uses.length;
  sources.pace.clicked(true);
  await refresh();
  const clicked = github.uses
    .slice(before)
    .flatMap((u) => (u.repository === app ? u.question : []));
  assert.deepEqual(clicked.sort(), ["Health", "Issues", "Pulls"]);
  assert.equal(await reads(app, 3, open), 0);

  now.waiting = [];
  pass(15 * 60);
  assert.equal(limits.level(), "normal");
  assert.ok((await reads(app, 5, open)) >= 4);
});

test("With few points, what an agent opened just before its end is not late", async (t) => {
  const { github, now, limits, reads, refresh } = world(t);
  await refresh();
  github.hour.left = 1400;
  now.working = [app];
  await reads(app, 2);
  assert.equal(limits.level(), "saving");
  assert.equal(await reads(app, 10), 5);
  now.working = [];
  assert.equal(await reads(app, 4), 2);
  await reads(app, 1);
  assert.ok((await reads(app, 15)) <= 1);
});

test("A click reads again also what changed too little to be read by itself", async (t) => {
  const { github, now, pass, refresh, sources } = world(t);
  now.working = [app];
  await refresh();
  const asked = async () => {
    const before = github.uses.length;
    await refresh();
    return github.uses
      .slice(before)
      .flatMap((u) => (u.repository === app ? u.question : []))
      .sort();
  };
  pass(130);
  assert.deepEqual(await asked(), ["Pulls"]);
  pass(130);
  sources.pace.clicked(true);
  assert.deepEqual(await asked(), ["Health", "Issues", "Pulls"]);
});

test("An action reads again whatever the level is", async (t) => {
  const { github, pass, limits, refresh, sources } = world(t);
  await refresh();
  github.hour.left = 400;
  pass(301);
  await refresh();
  assert.equal(limits.level(), "reserve");
  pass(61);
  github.open(app, "new", "c".repeat(40));
  const { prs } = await sources.readProjectSources({ tracker: "github" }, app);
  assert.equal(prs.length, 6);
});

test("The branches of a repository share one call, also when they are asked apart, and a new pull request of one shows within a minute", async (t) => {
  const { github, pass, sources } = world(t);
  const commit = "a".repeat(40);
  // A page shows the last answer while the next one is read.
  const later = () => {};
  const one = () => sources.readBranchPRs(app, "work", later);
  const two = () => sources.readBranch(app, "topic-0", commit, later);
  const asked = () => github.uses.filter((u) => u.question === "Branch").length;
  assert.deepEqual(await Promise.all([one(), two()]), [
    [],
    { prNumber: 200, pushed: true },
  ]);
  github.open(app, "work", commit);
  const before = asked();
  for (let i = 0; i < 4; i++) {
    pass(15);
    await one();
    await setImmediate();
    await two();
    await setImmediate();
  }
  assert.equal(asked() - before, 1);
  assert.equal((await one()).length, 1);
});

test("Only a click on this computer is `here`", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const pace = createPace({ level: () => "normal" });
  const readAt = Date.now();
  t.mock.timers.tick(1000);
  assert.equal(pace.rest(app, readAt, "page", 60), 60);
  pace.clicked(false);
  assert.equal(pace.rest(app, readAt, "page", 60), 0);
  assert.equal(pace.clickedHereAt(), -Infinity);
  pace.clicked(true);
  const now = Date.now();
  t.mock.timers.tick(1000);
  pace.clicked(false);
  assert.equal(pace.clickedHereAt(), now);
});
