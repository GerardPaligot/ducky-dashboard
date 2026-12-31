import "../testing/setup.ts";
import { memory } from "./repositories.fixture.ts";
import { after, leadWorld, step } from "./roadmaps.fixture.ts";
import { bodies, goes, sleeps, waitingDesign } from "./later.fixture.ts";
import { looking } from "./unblock.fixture.ts";
import { uuid, world, type World } from "./workflows.fixture.ts";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { type NotificationChoices } from "../shared/schema/notifications.ts";
import { backUp, restore } from "./storage/backups.ts";
import { openDevices } from "./storage/devices.ts";
import { lockReleases, writeProgress } from "./storage/release.ts";
import { openSettings } from "./storage/settings.ts";
import { openUpdates } from "./updates.ts";

const live = "a".repeat(40);
const wanted = "b".repeat(40);

// A live release that can be updated, and a paired device for each choice.
async function updated(w: World, ...choices: NotificationChoices[]) {
  const folder = join(dirname(w.dbPath), "live");
  const app = join(folder, "releases", live);
  mkdirSync(join(app, "deploy/gateway"), { recursive: true });
  writeFileSync(join(app, "deploy/mac-services.mjs"), "services");
  symlinkSync(join("releases", live), join(folder, "current"));
  const { dbPath } = w;
  w.services.updates = openUpdates({
    ...{ folder, app, dbPath, readMain: async () => [] },
    ...{ own: "example/ducky", urlOf: String, settings: openSettings() },
  });
  await w.restart(() => {
    const devices = openDevices(dbPath);
    for (const [i, choice] of choices.entries())
      devices.subscribe(
        "device" + i,
        {
          endpoint: "https://fcm.googleapis.com/" + i,
          keys: { p256dh: "", auth: "" },
        },
        choice,
      );
    devices.close();
    backUp(dbPath, "copy.sqlite");
  });
  return {
    folder,
    // The release script tries a version and goes back, without the replaced database.
    async fail(during = async () => {}) {
      const lock = lockReleases(folder);
      writeProgress(folder, wanted, "restart");
      await w.restart(() => {
        rmSync(dbPath);
        restore(dbPath, "copy.sqlite");
      });
      await during();
      writeProgress(folder, wanted, "failed", {
        message: "It does not answer.",
        wentBack: true,
      });
      lock!.close();
    },
  };
}

const all = { agents: true, prs: true, titles: false };
const none = { agents: false, prs: false, titles: false };

test("A failed update is told once to each device, with the tasks that need the owner", async (t) => {
  const w = await world(t, { openPR: true });
  await w.launch();
  await w.observe();
  const f = await updated(w, all, none);
  w.state.pushed.length = 0;
  await f.fail(async () => {
    await w.observe();
    await w.observe();
    assert.deepEqual(w.state.pushed, []);
    assert.deepEqual(await w.news(), []);
  });
  await w.observe();
  assert.deepEqual(await w.news(), ["workflow-stopped"]);
  const [message, other, ...more] = w.state.pushed;
  assert.deepEqual(more, []);
  assert.deepEqual(message, other);
  assert.match(message.title, /update.*failed/);
  assert.equal(
    message.body,
    "The restart failed. The previous version is live again. 1 task needs you.",
  );
  assert.equal(message.path, "/#overview");
  await w.observe();
  await w.restart();
  await w.observe();
  assert.equal(w.state.pushed.length, 2);

  // A rollback that failed is not news, because the owner asked for it.
  writeProgress(f.folder, live, "failed", {
    message: "It does not answer.",
  });
  await w.observe();
  assert.equal(w.state.pushed.length, 2);
});

test("A failed update says that the starts are paused, and adds the other news that a device wants", async (t) => {
  const w = await world(t, { review: undefined, fix: undefined });
  const request = await w.launch();
  await w.observe();
  const f = await updated(w, all, none);
  w.state.pushed.length = 0;
  await f.fail();
  w.end(w.agent(request.requestId));
  w.pass(5);
  await w.observe();
  const paused =
    "The restart failed. The previous version is live again. Planned starts are paused.";
  assert.deepEqual(w.state.pushed.map((m) => m.body).sort(), [
    paused,
    paused + " Also: Agent finished.",
  ]);

  // A second failure is news again. Nothing was left to the owner this time.
  await w.post("plans", { type: "pause", paused: false });
  w.pass(1);
  writeProgress(f.folder, wanted, "failed", {
    message: "It does not answer.",
    wentBack: true,
  });
  await w.observe();
  assert.deepEqual(
    w.state.pushed.slice(2).map((m) => m.body),
    Array(2).fill("The restart failed. The previous version is live again."),
  );
});

test("The first reminder says when somebody else decides, and there is no last one", async (t) => {
  const s = await waitingDesign(t);
  await goes(s, 18);
  const [body, ...more] = bodies(s);
  assert.match(body, /The Chief of Staff decides at 13:0\d\.$/);
  assert.deepEqual(more, []);
  // After a sleep the owner has 15 minutes more, and no reminder says that it still waits.
  await sleeps(s, 5 * 60);
  assert.ok((await s.one()).later);
  assert.deepEqual(bodies(s), []);
  await goes(s, 60);
  assert.deepEqual(bodies(s), []);
});

test("A click during a check gives the next part a new list of the agents", async (t) => {
  const { run, w } = await leadWorld(t);
  await run([step(1)]);
  await w.plan("before", {
    ...w.approved({ taskId: "example/app#3" }),
    workflow: undefined,
  });
  const started = w.state.started.length;
  const [paseo] = w.services.orchestrators;
  const { inventory } = paseo;
  // The plan of the lead lists the agents first.
  paseo.inventory = async (...given) => {
    paseo.inventory = inventory;
    const found = await inventory(...given);
    w.set("before", { status: "done" });
    await w.post("plans", { type: "pause", paused: false });
    return found;
  };
  await w.observe();
  assert.equal(w.state.started.length, started + 1);
});

// What Ducky asks from now on. `listed` is what it asks Git for each list of the agents.
async function watched(w: World) {
  const { services } = w;
  const asked: string[] = [];
  const watch = (on: object, name: string, as = name) => {
    const read = Reflect.get(on, name) as (...given: unknown[]) => unknown;
    Reflect.set(on, name, (...given: unknown[]) => {
      asked.push(as);
      return read(...given);
    });
  };
  for (const [name, read] of Object.entries(services))
    if (/^(check|read)/.test(name) && typeof read === "function")
      watch(services, name);
  for (const tool of services.orchestrators)
    watch(tool, "inventory", tool.id + " agents");
  // As on the Mac of the owner, where a page that is open made the list just before.
  services.shared = true;
  await w.restart();
  const listed = ["defaultBranch", "originUrl", "sharedFolder", "worktrees"];
  return async (during: () => Promise<unknown>) => {
    await w.get("snapshot?now");
    asked.length = 0;
    memory.asked();
    await during();
    const git = memory.asked().map(({ name }) => name);
    return {
      lists: asked.filter((name) => name.endsWith(" agents")).sort(),
      others: [
        ...new Set([
          ...asked.filter((name) => !name.endsWith(" agents")),
          ...git.filter((name) => !listed.includes(name)),
        ]),
      ].sort(),
    };
  };
}

const waiting: Record<
  string,
  {
    start: (t: TestContext) => Promise<World>;
    // What only another question can tell, such as a merge on GitHub.
    asks?: string[];
    // What Ducky reads again after some minutes.
    reads?: string;
  }
> = {
  "a plan": {
    async start(t) {
      const w = await world(t);
      await w.plan("before");
      return w;
    },
    reads: "readTaskDetail",
  },
  "a plan for a pull request": {
    async start(t) {
      const w = await world(t);
      const author = await w.launch({ ...w.approved(), workflow: undefined });
      w.write(author);
      w.openPull(author);
      w.state.listed = true;
      await w.plan("before", {
        ...w.approved({
          ...{ profile: "reviewer", taskId: undefined, prNumber: 7 },
          revision: w.state.pull!.headRefOid,
          bot: { id: uuid(2), instructions: "Be brief." },
        }),
        workflow: undefined,
      });
      return w;
    },
    reads: "readOpenPR",
  },
  "a proposal": {
    async start(t) {
      const l = await leadWorld(t);
      const { services, state } = l.w;
      const { readTaskDetail } = services;
      services.readTaskDetail = async (...given) => {
        if (state.githubDown) throw Error("private");
        return readTaskDetail(...given);
      };
      await l.propose([step(1), step(2, { after: after("step-1") })]);
      return l.w;
    },
    reads: "readTaskDetail",
  },
  "an approved plan": {
    async start(t) {
      const l = await leadWorld(t);
      await l.run([step(1), step(2, { after: after("step-1") })]);
      return l.w;
    },
  },
  "a workflow": {
    async start(t) {
      const w = await world(t);
      await w.launch();
      return w;
    },
  },
  "a workflow in review": {
    async start(t) {
      const w = await world(t);
      await w.reviewing();
      return w;
    },
    asks: ["branchesOf", "readOpenPR"],
  },
  "a blocked agent": {
    start: async (t) => (await looking(t)).w,
    asks: ["branchesOf", "readOutcomes"],
  },
};

for (const [name, { start, asks = [], reads }] of Object.entries(waiting))
  test(`The second check asks nothing again for ${name} when nothing changed`, async (t) => {
    const w = await start(t);
    const { state } = w;
    const asked = await watched(w);
    const failures: Record<string, () => () => void> = {
      nothing: () => () => {},
      GitHub() {
        state.githubDown = true;
        return () => (state.githubDown = false);
      },
      Git: () => memory.fail("slow"),
      "a tool"() {
        state.down = ["paseo"];
        return () => (state.down = []);
      },
    };
    for (const [failed, fail] of Object.entries(failures)) {
      const repair = fail();
      // Long enough for what Ducky only reads from time to time.
      w.pass(6);
      const first = await asked(w.observe);
      if (reads && ["nothing", "GitHub"].includes(failed))
        assert.ok(first.others.includes(reads), failed);
      // The plan of a lead sees what its workflow says one check later.
      await w.observe();
      w.pass(1);
      const { lists, others } = await asked(w.observe);
      assert.deepEqual(lists, [...new Set(lists)], failed);
      const more = others.filter((question) => !asks.includes(question));
      assert.deepEqual(more, [], failed);
      repair();
    }
  });
