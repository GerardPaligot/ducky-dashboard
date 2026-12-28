import "../../testing/setup.ts";
import "../fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { hub } from "./hub.fixture.ts";
import { createSources } from "./index.ts";
import { createPoints } from "./points.ts";
import { createFailureLog, guard } from "./problems.ts";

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
  const points = createPoints();
  const log = createFailureLog(() => {});
  const sources = createSources(
    guard(github.run, log, points),
    { originUrl: async () => `https://github.com/${app}.git` },
    log,
    points,
  );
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
    ...{ github, now, points, refresh, sources },
    pass: (seconds: number) => t.mock.timers.tick(seconds * 1000),
    // How often the pull requests of a repository are read in so many minutes.
    async reads(repository: string, minutes: number, each = () => {}) {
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
        .filter((u) => u.question === "Pulls" && u.repository === repository)
        .length;
    },
  };
}

test("A quiet project is read every 5 minutes, and one with an agent as often as before", async (t) => {
  const { now, reads, refresh } = world(t);
  now.working = [app];
  await refresh();
  assert.equal(await reads(app, 20), 20);
  assert.equal(await reads(other, 20), 4);
  // What its agent opened just before its end is not late.
  now.working = [];
  assert.equal(await reads(app, 5), 4);
  assert.equal(await reads(app, 20), 4);
  now.waiting = [app.toUpperCase()];
  assert.equal(await reads(app, 20), 20);
});

test("A quiet project that opens shows its last data at once, and is read again", async (t) => {
  const { github, pass, refresh, sources } = world(t);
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
  const { github, now, pass, points, reads, refresh, sources } = world(t);
  const open = () => sources.pace.opened(app);
  await refresh();
  github.hour.left = 1400;
  now.waiting = [other];
  await reads(app, 2, open);
  assert.equal(points.level(), "saving");
  assert.equal(await reads(app, 20, open), 10);
  assert.equal(await reads(other, 4, open), 4);
  now.waiting = [];
  assert.ok((await reads(other, 15, open)) <= 1);

  github.hour.left = 400;
  now.waiting = [other];
  await reads(other, 2, open);
  assert.equal(points.level(), "reserve");
  assert.equal(await reads(app, 5, open), 0);
  assert.equal(await reads(other, 5, open), 5);
  // A click of the owner is work too.
  const before = github.uses.length;
  sources.pace.clicked();
  await refresh();
  const clicked = github.uses
    .slice(before)
    .flatMap((u) => (u.repository === app ? u.question : []));
  assert.deepEqual(clicked.sort(), ["Health", "Issues", "Pulls"]);
  assert.equal(await reads(app, 3, open), 0);

  now.waiting = [];
  pass(15 * 60);
  assert.equal(points.level(), "normal");
  assert.ok((await reads(app, 5, open)) >= 4);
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
  sources.pace.clicked();
  assert.deepEqual(await asked(), ["Health", "Issues", "Pulls"]);
});

test("An action reads again whatever the level is", async (t) => {
  const { github, pass, points, refresh, sources } = world(t);
  await refresh();
  github.hour.left = 400;
  pass(301);
  await refresh();
  assert.equal(points.level(), "reserve");
  pass(61);
  github.open(app, "new", "c".repeat(40));
  const { prs } = await sources.readProjectSources({ tracker: "github" }, app);
  assert.equal(prs.length, 6);
});
