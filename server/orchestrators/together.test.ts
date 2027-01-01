import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { ComputerAway, isAway } from "../computers/away.ts";
import { openComputers } from "../computers/index.ts";
import { linux, pretend } from "../computers/pretend.fixture.ts";
import { listing, type Part } from "../computers/slow-log.ts";
import { waits } from "../sources/cache.ts";
import { openSettings } from "../storage/settings.ts";
import { type Orchestrator } from "./index.ts";
import { type Inventory } from "./inventory.ts";
import { keepInventories } from "./kept.ts";
import { together } from "./together.ts";

const root = "/srv/app";

const shows = (id: string): Inventory => ({
  projects: [{ root, name: "App", handle: "p", git: true }],
  workspaces: [{ path: root, root, name: "App", handle: "w" }],
  agents: [
    {
      ...{ id, title: id, parsableTitle: id, provider: "codex" },
      ...{ updatedAt: "2026-01-01T00:00:00Z", status: "idle", unread: false },
      ...{ path: root, cwd: root, reusable: true },
    },
  ],
  busy: [],
});

// Paseo on this Mac and on another computer, whose answers a test chooses.
function world(t: TestContext, overSsh = true) {
  const there = pretend();
  const settings = openSettings();
  const lines: string[] = [];
  const computers = openComputers(
    settings,
    (_, events) => there.open(events),
    undefined,
    (line) => lines.push(line.replace(/load [\d.]+$/, "load")),
  );
  t.after(() => computers.close());
  const asked: string[] = [];
  const answers = {
    mac: async (): Promise<Inventory | null> => shows("one"),
    far: async (): Promise<Inventory | null> => shows("one"),
  };
  const tool = (name: "far" | "mac") =>
    ({
      id: "paseo",
      inventory: () => answers[name](),
      async rename(id: string) {
        asked.push(name + " " + id);
      },
      async parentOf(id: string) {
        asked.push(name + " " + id);
        return "bot";
      },
      async records(ids: string[]) {
        return ids.map((agentId) => ({ agentId, unread: true }));
      },
      quotas: async () => [],
      async accounts() {
        asked.push(name);
        return [];
      },
    }) as Partial<Orchestrator> as Orchestrator;
  const both = together(tool("mac"), computers, () => {
    const raw = tool("far");
    return {
      ...raw,
      async inventory() {
        // Its answer comes over the connection.
        if (overSsh) await there.link.disk.infos([]);
        return raw.inventory();
      },
    };
  });
  computers.change(() => [linux]);
  return { answers, asked, both, computers, lines, there };
}

const ids = (found: Inventory | null) => found?.agents.map((a) => a.id);

test("The same path and the same ID on two computers are two agents", async (t) => {
  const { asked, both, there } = world(t);
  const { computer } = there;
  const found = (await both.inventory())!;
  assert.deepEqual(ids(found), ["one", computer + "_one"]);
  assert.deepEqual(
    found.workspaces.map((w) => [w.path, w.handle]),
    [
      [root, "w"],
      [computer + ":" + root, computer + "_w"],
    ],
  );
  await both.rename("one", "Name");
  await both.rename(computer + "_one", "Name");
  await both.accounts("codex");
  await both.accounts("codex", computer);
  assert.deepEqual(asked, ["mac one", "far one", "mac", "far"]);
});

test("An action on this Mac asks nothing of another computer", async (t) => {
  const { both, there } = world(t);
  assert.deepEqual(ids(await both.inventory(undefined, "mac")), ["one"]);
  assert.deepEqual(there.state.asked, []);
});

test("A computer that is away hides nothing of this Mac, and only a page shows its last agents", async (t) => {
  const { answers, both, computers, there } = world(t);
  const [kept] = keepInventories([both], undefined, computers.lastOf);
  await kept.inventory();
  there.become("away");
  const action = (await both.inventory())!;
  assert.deepEqual(ids(action), ["one"]);
  assert.deepEqual(action.away, [
    {
      computer: there.computer,
      reason: "The Linux computer does not answer.",
    },
  ]);
  const page = (await kept.inventory())!;
  assert.deepEqual(
    page.agents.map((a) => [a.id, a.reusable]),
    [
      ["one", true],
      [there.computer + "_one", false],
    ],
  );
  assert.ok(page.away![0].at);
  assert.ok(!page.older);
  answers.mac = async () => {
    throw Error("silent");
  };
  await assert.rejects(both.inventory());
});

test("The agent of a computer that is off is never one that is gone", async (t) => {
  const { both, computers, there } = world(t);
  const all = ["one", there.computer + "_one"];
  assert.equal((await both.records!(all)).length, 2);
  computers.change((known) => known.map((c) => ({ ...c, on: false })));
  await assert.rejects(both.records!(all), isAway);
});

test("The parent of an agent is asked on its own computer", async (t) => {
  const { asked, both, there } = world(t);
  assert.equal(await both.parentOf!("one"), "bot");
  const far = await both.parentOf!(there.computer + "_one");
  assert.equal(far, there.computer + "_bot");
  assert.deepEqual(asked, ["mac one", "far one"]);
});

test("A tool that this Mac does not have works on another computer", async (t) => {
  const { answers, both, there } = world(t);
  answers.mac = async () => null;
  const found = (await both.inventory())!;
  assert.deepEqual(ids(found), [there.computer + "_one"]);
  assert.equal(found.missing, true);
  answers.far = async () => null;
  const none = (await both.inventory())!;
  assert.match(none.away![0].reason, /Paseo is not installed there/);
});

test("A slow computer does not hold back this Mac, and an older answer never replaces a newer one", async (t) => {
  const { answers, both, computers, there } = world(t);
  let first!: (found: Inventory) => void;
  answers.far = () => new Promise((resolve) => (first = resolve));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const slow = waits.run({}, () => both.inventory());
  await new Promise(setImmediate);
  t.mock.timers.tick(2500);
  const found = (await slow)!;
  assert.deepEqual([ids(found), found.away?.length], [["one"], 1]);
  t.mock.timers.reset();

  answers.far = async () => shows("newer");
  await both.inventory();
  first(shows("older"));
  await new Promise(setImmediate);
  const last = computers.lastOf("paseo", there.computer)!.inventory;
  assert.deepEqual(ids(last), [there.computer + "_newer"]);
});

test("The log says that a list is late, then that it came", async (t) => {
  const { answers, both, computers, lines, there } = world(t);
  let come!: (found: Inventory) => void;
  let part: Part | undefined = "files";
  answers.far = () => {
    // What the connection does with a question of the list, and with its limit for a page.
    assert.equal(waits.getStore(), undefined);
    if (part) listing.getStore()!.add({ part });
    return new Promise((resolve) => (come = resolve));
  };
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const start = "Another computer (1) · slow · ";
  const ssh = "connected, answers in 0.0 s · Ducky 0.0 s behind · load";
  const ask = async (how: () => Promise<unknown>, ms: number) => {
    lines.length = 0;
    const asked = how();
    await new Promise(setImmediate);
    t.mock.timers.tick(ms - 1);
    await new Promise(setImmediate);
    assert.deepEqual(lines, []);
    t.mock.timers.tick(1);
    await asked;
    await new Promise(setImmediate);
  };
  await ask(() => waits.run({}, () => both.inventory()), 2500);
  assert.deepEqual(lines, [`${start}files · no answer after 2.5 s · ${ssh}`]);
  t.mock.timers.tick(5900);
  come(shows("late"));
  await new Promise(setImmediate);
  assert.deepEqual(lines.slice(1), [`${start}files · answered after 8.4 s`]);
  const last = computers.lastOf("paseo", there.computer)!.inventory;
  assert.deepEqual(ids(last), [there.computer + "_late"]);

  // Nothing is open over SSH, as for a tool that a command on this Mac asks.
  part = undefined;
  await ask(() => both.inventory(), 5000);
  assert.deepEqual(lines, [
    `${start}agent tool · no answer after 5.0 s · ${ssh}`,
  ]);
  come(shows("late"));
});

test("The log says that nothing was connected, and nothing about a computer that was removed", async (t) => {
  const { answers, both, computers, lines, there } = world(t);
  let fail!: (error: Error) => void;
  answers.far = () => new Promise((_, reject) => (fail = reject));
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const isLate = async () => {
    const page = waits.run({}, () => both.inventory());
    await new Promise(setImmediate);
    there.become("away");
    t.mock.timers.tick(2500);
    await page;
    await new Promise(setImmediate);
  };
  await isLate();
  assert.match(lines[0], /agent tool · no answer after 2\.5 s · not conn/);
  const fails = async (error: Error) => {
    t.mock.timers.tick(500);
    fail(error);
    await new Promise(setImmediate);
  };
  // Nothing answered while the connection was lost.
  await fails(Error("Its command failed."));
  assert.equal(lines.length, 1);
  // Nor if it is already back, or if the command was only stopped.
  for (const error of [
    new ComputerAway(there.computer),
    Object.assign(Error("Stopped"), { killed: true }),
  ]) {
    lines.length = 0;
    there.become("ready");
    await isLate();
    there.become("ready");
    await fails(error);
    assert.equal(lines.length, 1);
  }
  await isLate();
  there.become("ready");
  await fails(Error("Its command failed."));
  assert.match(lines.at(-1)!, /agent tool · answered after 3\.0 s$/);
  await isLate();
  const { length } = lines;
  there.become("ready");
  computers.change(() => []);
  await fails(Error("Its command failed."));
  assert.equal(lines.length, length);
});

test("A tool that is not asked over SSH is not asked while its computer is away", async (t) => {
  const { answers, both, computers, there } = world(t, false);
  let count = 0;
  // It never returns.
  answers.far = () => (count++, new Promise(() => {}));
  there.become("away");
  const found = (await both.inventory())!;
  assert.equal(count, 0);
  assert.deepEqual(ids(found), ["one"]);
  assert.match(found.away![0].reason, /does not answer/);
  // The connection breaks while the tool fails in its own words.
  there.become("ready");
  answers.far = async () => {
    there.become("away");
    throw Error("Its command failed.");
  };
  const { away } = (await both.inventory())!;
  assert.equal(away![0].reason, "The Linux computer does not answer.");
  assert.ok(computers.shown()[0].awaySince);
});

test("One path that Ducky refuses does not hide the other ones", async (t) => {
  const { answers, both, there } = world(t);
  const far = shows("one");
  far.workspaces.push({ ...far.workspaces[0], path: "/srv/a\nb", handle: "x" });
  far.workspaces.push({
    ...far.workspaces[0],
    path: "/srv/../..",
    handle: "y",
  });
  far.agents.push({ ...far.agents[0], id: "two", cwd: "relative" });
  answers.far = async () => far;
  const found = (await both.inventory())!;
  assert.deepEqual(ids(found), ["one", there.computer + "_one"]);
  assert.equal(found.workspaces.length, 2);
});

// A page and its limit, while the list of the other computer comes when a test wants.
function lateWorld(t: TestContext) {
  const w = world(t);
  const { computer } = w.there;
  const [kept] = keepInventories([w.both], undefined, w.computers.lastOf);
  const open: {
    come(found: Inventory): void;
    fail(error: unknown): void;
  }[] = [];
  const passes = () => new Promise(setImmediate);
  const now = Date.parse("2026-01-01T10:00:00Z");
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const wait = async (ms: number) => {
    await passes();
    t.mock.timers.tick(ms);
    await passes();
  };
  return {
    ...{ ...w, computer, kept, open, passes, wait },
    delay() {
      w.answers.far = () =>
        new Promise((come, fail) => open.push({ come, fail }));
    },
    page: (touched = false) => waits.run({ touched }, () => kept.inventory()),
    shown: () => w.computers.shown()[0],
  };
}

test("A late list leaves the last one on a page, until the new one comes", async (t) => {
  const w = lateWorld(t);
  await w.page();
  const { readAt } = w.shown();
  await w.wait(60_000);
  w.delay();
  const asked = w.page();
  await w.wait(2499);
  assert.equal(w.shown().slow, undefined);
  await w.wait(1);
  const page = (await asked)!;
  assert.deepEqual(ids(page), ["one", w.computer + "_one"]);
  // They can still take work, and nothing of this Mac is old.
  assert.ok(page.agents.every((a) => a.reusable) && !page.older);
  const reason = "The Linux computer was too slow.";
  assert.deepEqual(page.away, [
    { computer: w.computer, reason, slow: true, at: readAt },
  ]);
  const { awaySince, reason: why, slow, state } = w.shown();
  assert.deepEqual(
    { awaySince, slow, state, why },
    { awaySince: undefined, slow: { readAt }, state: "ready", why: undefined },
  );
  w.open[0].come(shows("new"));
  await w.passes();
  assert.equal(w.shown().slow, undefined);
  w.answers.far = async () => shows("new");
  assert.deepEqual(ids(await w.page()), ["one", w.computer + "_new"]);
});

test("The busy folders of a slow computer stay on a page", async (t) => {
  const w = lateWorld(t);
  const busy = [{ path: root }];
  w.answers.far = async () => ({ ...shows("one"), busy, ambiguous: [root] });
  await w.page();
  w.delay();
  const asked = w.page();
  await w.wait(2500);
  const path = w.computer + ":" + root;
  const page = (await asked)!;
  assert.deepEqual([page.busy, page.ambiguous], [[{ path }], [path]]);
});

test("Pages share a late question, and an action asks its own", async (t) => {
  const w = lateWorld(t);
  w.delay();
  const first = w.page();
  await w.wait(1000);
  const second = w.page();
  await w.wait(1500);
  assert.equal((await first)!.away![0].slow, true);
  assert.equal(w.open.length, 1);
  await w.wait(1000);
  await second;
  // One question has one line.
  assert.equal(w.lines.length, 1);
  const action = w.both.inventory();
  const check = waits.run({ patient: true }, () => w.both.inventory());
  const click = w.page(true);
  await w.passes();
  assert.equal(w.open.length, 4);
  for (const { come } of w.open) come(shows("one"));
  await Promise.all([action, check, click]);
  w.delay();
  const next = w.page();
  await w.passes();
  assert.equal(w.open.length, 5);
  w.open[4].come(shows("one"));
  await next;
});

test("Only a check waits 15 seconds, and only for the first late list", async (t) => {
  const w = lateWorld(t);
  w.delay();
  const waitsFor = async (ask: () => Promise<Inventory | null>, ms: number) => {
    let isOver = false;
    const asked = ask().finally(() => (isOver = true));
    await w.wait(ms - 1);
    assert.equal(isOver, false);
    await w.wait(1);
    assert.equal(isOver, true);
    return (await asked)!;
  };
  const check = () => waits.run({ patient: true }, () => w.both.inventory());
  const { away } = await waitsFor(check, 15_000);
  // An action never gets the last list.
  assert.equal(away![0].at, undefined);
  await waitsFor(check, 5000);
  await waitsFor(() => w.both.inventory(), 5000);
  w.open.at(-1)!.come(shows("one"));
  await w.passes();
  await waitsFor(check, 15_000);
});

test("A clear failure that comes late is said at the next look", async (t) => {
  const w = lateWorld(t);
  await w.page();
  w.delay();
  const asked = w.page();
  await w.wait(2500);
  await asked;
  w.open[0].fail(Error("It is closed."));
  await w.passes();
  const { reason, slow } = w.shown();
  assert.match(reason!, /^The Linux computer: Paseo answered with an error/);
  assert.equal(slow, undefined);
});

test("After 2 minutes without an answer, the tool has its name", async (t) => {
  const w = lateWorld(t);
  await w.page();
  w.delay();
  const asked = w.page();
  await w.wait(2500);
  await asked;
  await w.wait(120_000);
  const next = w.page();
  await w.wait(2500);
  const reason = "Paseo on The Linux computer does not answer.";
  const { away, agents } = (await next)!;
  assert.deepEqual([away![0].reason, away![0].slow], [reason, undefined]);
  assert.equal(agents[1].reusable, false);
  const { awaySince, reason: why } = w.shown();
  assert.ok(awaySince);
  assert.equal(why, reason);
});

test("A command that reached its own time limit is slow, and no failure", async (t) => {
  const w = lateWorld(t);
  const stopped = Object.assign(Error("Stopped"), { killed: true, code: 143 });
  w.answers.far = async () => {
    throw stopped;
  };
  const { away } = (await w.both.inventory())!;
  assert.deepEqual(away, [
    {
      computer: w.computer,
      reason: "The Linux computer was too slow.",
      slow: true,
    },
  ]);
  assert.deepEqual(w.shown().slow, {});
});

test("A connection that is lost during a late list says so, and leaves no mark", async (t) => {
  const w = lateWorld(t);
  await w.page();
  w.delay();
  const asked = w.page();
  await w.wait(2500);
  await asked;
  w.there.become("away");
  const { away } = (await w.page())!;
  const reason = "The Linux computer does not answer.";
  assert.deepEqual([away![0].reason, away![0].slow], [reason, undefined]);
  assert.equal(w.shown().slow, undefined);
  w.there.become("ready");
  assert.equal(w.shown().slow, undefined);
});

test("A connection that is lost and back before the answer leaves no mark either", async (t) => {
  const w = lateWorld(t);
  await w.page();
  w.delay();
  const asked = w.page();
  await w.wait(2500);
  await asked;
  assert.ok(w.shown().slow);
  w.open[0].fail(new ComputerAway(w.computer));
  await w.passes();
  const { reason, slow } = w.shown();
  assert.deepEqual([reason, slow], [undefined, undefined]);
});
