import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  branch,
  job,
  red,
  running,
  sha,
  type Commit,
} from "../services/github/health.fixture.ts";
import { readAftermath } from "../services/github/aftermath.ts";
import { aloneWorld } from "./alone.fixture.ts";
import { Paused } from "./sources/gate.ts";
import { openAftermath } from "./storage/aftermath.ts";
import { mainAt, world } from "./workflows.fixture.ts";

const app = "example/app";
const hour = 60;

const secret = "Invented words of a person";

const green = [job("Tests")];

// A project on a false GitHub, where the second merge broke the branch and the third one
// took the first one back.
async function start(t: TestContext) {
  const w = await world(t);
  const commit = (id: string, at: number, checks: Commit["checks"]) => ({
    ...{ id, at, checks, message: secret },
    pull: { number: at, title: secret },
  });
  const g = branch([
    commit("c", 10, [red()]),
    commit("b", 20, [red()]),
    commit("a", 30, green),
  ]);
  g.merged = [10, 20, 30].map((number) => ({
    ...{ number, at: number, title: secret },
    body: secret + (number === 10 ? "\n\nReverts example/app#30\n" : ""),
    commits: [{ id: "f" + number, message: secret }],
  }));
  const asked: { from: string; doubted: string[] }[] = [];
  const github = { paused: false };
  w.services.readAftermath = async (repository, from, doubted) => {
    asked.push({ from, doubted });
    if (github.paused) throw new Paused("code");
    return readAftermath(g.read, repository, from, doubted);
  };
  w.state.health = mainAt("c", { kind: "passed" });
  await w.noted();
  await w.restart(() => {
    // Ducky records since long ago, and did not read GitHub yet.
    w.sql("UPDATE resultSince SET at='2026-01-01T00:00:00.000Z'");
    w.sql("DELETE FROM aftermathReads");
  });
  const observe = async () => {
    await w.observe();
    // Only an open project is searched.
    await w.get(`projects/${w.project.id}?now`);
    await w.noted();
    return asked.length;
  };
  const stored = <T>(
    read: (store: ReturnType<typeof openAftermath>) => T,
  ): T => {
    const store = openAftermath(w.dbPath);
    try {
      return read(store);
    } finally {
      store.close();
    }
  };
  return {
    ...{ w, g, asked, github, observe, stored },
    problems: () =>
      stored((s) =>
        [...s.problems(app)]
          .sort()
          .map(([n, reasons]) => [n, ...reasons.map((r) => r.kind)]),
      ),
    // GitHub sees the time pass too.
    pass(minutes: number) {
      w.pass(minutes);
      for (const c of [...g.commits, ...g.merged]) c.at += minutes;
    },
  };
}

test("GitHub is asked again only after a change, or after some hours", async (t) => {
  const f = await start(t);
  assert.equal(await f.observe(), 1);
  assert.deepEqual(f.problems(), [
    [20, "broke"],
    [30, "reverted"],
  ]);
  assert.deepEqual(f.asked[0], {
    from: new Date(Date.now() - 31 * 24 * hour * 60_000).toISOString(),
    doubted: [],
  });
  f.pass(5 * hour);
  assert.equal(await f.observe(), 1);
  f.pass(hour);
  assert.equal(await f.observe(), 2);
  assert.deepEqual(f.asked[1].doubted, [sha("b")]);

  // The same commit has another state, but it is too early.
  f.w.state.health = mainAt("c", { kind: "running" });
  f.pass(9);
  assert.equal(await f.observe(), 2);
  f.pass(1);
  assert.equal(await f.observe(), 3);
  f.w.state.health = mainAt("d", { kind: "running" });
  f.pass(10);
  assert.equal(await f.observe(), 4);
  // It begins a little before the end of the last read.
  assert.equal(
    f.asked[3].from,
    new Date(Date.now() - 20 * 60_000).toISOString(),
  );
  f.pass(10);
  assert.equal(await f.observe(), 4);
  // Nobody can say if something changed.
  f.w.state.health = undefined;
  assert.equal(await f.observe(), 5);
  f.pass(10);
  assert.equal(await f.observe(), 6);
});

test("What still runs is read again, without another change", async (t) => {
  const f = await start(t);
  f.g.commits[0].checks = [running()];
  await f.observe();
  f.pass(10);
  assert.equal(await f.observe(), 2);
});

test("A failure is tried again after 10 minutes, also a first one or a pause", async (t) => {
  const f = await start(t);
  f.g.down = true;
  assert.equal(await f.observe(), 1);
  assert.equal(
    f.stored((s) => s.state(app)),
    undefined,
  );
  f.pass(9);
  assert.equal(await f.observe(), 1);
  f.pass(1);
  assert.equal(await f.observe(), 2);
  f.g.down = false;
  f.pass(10);
  assert.equal(await f.observe(), 3);

  f.github.paused = true;
  f.w.state.health = mainAt("d", { kind: "passed" });
  f.pass(10);
  assert.equal(await f.observe(), 4);
  assert.equal(
    f.stored((s) => s.state(app)!.failed),
    true,
  );
  assert.equal(f.problems().length, 2);
  f.github.paused = false;
  f.pass(10);
  assert.equal(await f.observe(), 5);
  assert.equal(
    f.stored((s) => s.state(app)!.failed),
    false,
  );
});

test("The record stays after a restart, and when the branch is repaired", async (t) => {
  const f = await start(t);
  await f.observe();
  await f.w.restart();
  assert.equal(await f.observe(), 1);
  f.g.commits.unshift({ id: "d", at: 0, pull: { number: 4 }, checks: green });
  f.w.state.health = mainAt("d", { kind: "passed" });
  f.pass(10);
  assert.equal(await f.observe(), 2);
  assert.deepEqual(f.problems(), [
    [20, "broke"],
    [30, "reverted"],
  ]);
});

test("When the same commit passes later, the next one can be the one that broke it", async (t) => {
  const f = await start(t);
  await f.observe();
  f.g.commits[1].checks = green;
  f.w.state.health = mainAt("c", { kind: "running" });
  f.pass(10);
  await f.observe();
  assert.deepEqual(f.problems(), [
    [10, "broke"],
    [30, "reverted"],
  ]);
  f.pass(10);
  assert.equal(await f.observe(), 3);
  f.pass(10);
  assert.equal(await f.observe(), 3);
});

test("Two projects with one repository read it once", async (t) => {
  const f = await start(t);
  await f.w.addProject();
  assert.equal(await f.observe(), 1);
});

test("Nothing is read in reserve, or from before Ducky records", async (t) => {
  const f = await start(t);
  const { limits } = f.w.services;
  f.w.services.limits = { ...limits, level: () => "reserve" };
  await f.w.restart();
  assert.equal(await f.observe(), 0);
  f.w.services.limits = limits;
  const since = new Date(Date.now() - hour * 60_000).toISOString();
  await f.w.restart(() => f.w.sql("UPDATE resultSince SET at=?", since));
  assert.equal(await f.observe(), 1);
  assert.equal(f.asked[0].from, since);
});

test("A project without a code service has nothing to read", async (t) => {
  const w = await aloneWorld(t);
  let asked = 0;
  w.services.readAftermath = async () => {
    asked++;
    throw Error("private");
  };
  await w.restart();
  const log = t.mock.method(process.stderr, "write", () => true);
  await w.observe();
  await w.noted();
  assert.deepEqual([asked, log.mock.callCount()], [0, 0]);
});

test("Nothing that somebody wrote is stored or logged", async (t) => {
  const written: string[] = [];
  t.mock.method(process.stderr, "write", (text: string) => {
    written.push(text);
    return true;
  });
  const f = await start(t);
  await f.observe();
  assert.equal(f.problems().length, 2);
  await f.w.restart(() => {
    assert.ok(!readFileSync(f.w.dbPath).includes(secret));
  });
  assert.ok(!written.join("").includes(secret));
});
