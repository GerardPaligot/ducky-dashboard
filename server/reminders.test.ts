import "../testing/setup.ts";
import { approving } from "./designs.fixture.ts";
import {
  after,
  pair,
  reminders,
  rows,
  until,
  wanted,
} from "./reminders.fixture.ts";
import { leadWorld, step } from "./roadmaps.fixture.ts";
import { part, proposal, splitWorld } from "./splits.fixture.ts";
import { world, type World } from "./workflows.fixture.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { heldBy } from "../shared/held.ts";
import { withServices } from "../shared/services.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type NotificationChoices } from "../shared/schema/notifications.ts";
import { type SourceProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type ShownRun } from "../shared/schema/workflows.ts";
import { type Message } from "./push.ts";
import { remind, reminderMessage } from "./reminders.ts";
import { openReminders } from "./storage/reminders.ts";
import { DatabaseSync } from "node:sqlite";

const loose = (w: World, n = 1) => ({
  ...w.approved({ taskId: "example/app#" + n }),
  workflow: undefined,
});

// An agent that waits inside its turn since this time of the day.
async function waits(
  t: TestContext,
  [hours, minutes] = [10, 0],
  ...choices: NotificationChoices[]
) {
  const w = await world(t);
  pair(w, ...(choices.length ? choices : [wanted]));
  until(w, hours, minutes);
  const { requestId } = await w.launch(loose(w));
  const agent = w.agent(requestId);
  w.set(agent, { status: "waiting" });
  await w.observe();
  assert.deepEqual(reminders(w), []);
  return Object.assign(w, { waiting: agent });
}

const says = (length: string) => [`Agent that waits for you, ${length}`];

test("What still waits gets a reminder after 15 minutes and after 4 hours, and no third one", async (t) => {
  const w = await waits(t);
  assert.deepEqual(await after(w, 14), []);
  w.pass(1);
  await w.observe();
  assert.deepEqual(reminders(w), [
    {
      title: "Still waits for you",
      body: "Agent that waits for you, 15 minutes",
      path: "/#open/" + encodeURIComponent("Agent:" + w.waiting),
    },
  ]);
  assert.deepEqual(await after(w, 224), []);
  assert.deepEqual(await after(w, 1), says("4 hours"));
  for (const minutes of [1, 60, 240, 1440])
    assert.deepEqual(await after(w, minutes), []);
});

test("An answer just before a reminder keeps it away, and the same item waits again later", async (t) => {
  const w = await waits(t);
  w.pass(14);
  w.set(w.waiting, { status: "running" });
  assert.deepEqual(await after(w, 1), []);
  assert.deepEqual(rows(w), []);
  w.set(w.waiting, { status: "waiting" });
  await w.observe();
  assert.deepEqual(await after(w, 15), says("15 minutes"));
  w.pass(224);
  w.set(w.waiting, { status: "running" });
  assert.deepEqual(await after(w, 1), []);
});

test("Several items that are due together are in one notification", async (t) => {
  const w = await waits(t);
  await w.plan("before", loose(w, 2));
  await w.plan("before", loose(w, 3));
  // Nobody knows if they started, so each one is a planned agent that needs the owner.
  const db = new DatabaseSync(w.dbPath);
  for (const { id, record } of db.prepare("SELECT * FROM plans").all())
    db.prepare("UPDATE plans SET record=? WHERE id=?").run(
      JSON.stringify({
        ...JSON.parse(record as string),
        state: { kind: "unconfirmed", reason: "Nobody knows." },
      }),
      id,
    );
  db.close();
  await w.observe();
  w.pass(15);
  await w.observe();
  assert.deepEqual(reminders(w), [
    {
      title: "3 items still wait for you",
      body: "Up to 15 minutes: Planned agent · Agent that waits for you",
      path: "/#overview",
    },
  ]);
});

test("One notification says how long the oldest waits, and each thing that happens next", () => {
  const at = (hour: number, minute = 0) =>
    new Date(2026, 2, 10, hour, minute).toISOString();
  const design = (more: object) => ({
    ...{ since: at(9), words: "design to review" },
    item: {
      entry: {
        kind: "Design",
        value: {
          ...{ id: "d", decides: "you" },
          ...{ state: { kind: "review", version: "a" }, ...more },
        },
      },
    },
  });
  const decided = (hour: number) =>
    design({ later: { version: "a", until: at(hour) } });
  const sends = design({
    checks: [
      {
        version: "a",
        answer: {
          ...{ kind: "ask", because: "scope" },
          recommend: { do: "send", message: "Keep it." },
        },
        later: { until: at(14) },
      },
    ],
  });
  const body = (now: string, ...items: object[]) =>
    reminderMessage(
      items as Parameters<typeof reminderMessage>[0],
      false,
      Date.parse(now),
    ).body;
  assert.equal(
    body(at(9, 20), { ...decided(13), since: at(9, 5) }, decided(15), sends),
    "Up to 20 minutes: Design to review. The Chief of Staff decides at 13:00. Ducky sends the work back at 14:00.",
  );
  // A time that is long over says nothing.
  assert.equal(body(at(15), decided(13)), "Design to review, 6 hours");
});

test("Nothing comes between 22:00 and 8:00, and one reminder then replaces both", async (t) => {
  const w = await waits(t, [21, 50]);
  assert.deepEqual(await after(w, 15), []);
  assert.deepEqual(await after(w, 9 * 60 + 54), []);
  assert.deepEqual(await after(w, 1), says("10 hours"));
  assert.deepEqual(await after(w, 60), []);
  assert.deepEqual(await after(w, 600), []);
});

test("A wait from the end of the night gets both reminders, an hour apart", async (t) => {
  const w = await waits(t, [4, 30]);
  assert.deepEqual(await after(w, 209), []);
  assert.deepEqual(await after(w, 1), says("3 hours"));
  assert.deepEqual(await after(w, 59), []);
  assert.deepEqual(await after(w, 1), says("4 hours"));
  assert.deepEqual(await after(w, 240), []);
});

test("A computer that slept sends one reminder in the place of those that were missed", async (t) => {
  const w = await waits(t);
  assert.deepEqual(await after(w, 360), says("6 hours"));
  assert.deepEqual(await after(w, 1), []);
  assert.deepEqual(await after(w, 60), []);
});

test("A restart after each reminder repeats none", async (t) => {
  const w = await waits(t);
  assert.deepEqual(await after(w, 15), says("15 minutes"));
  await w.restart();
  assert.deepEqual(await after(w, 1), []);
  assert.deepEqual(await after(w, 224), says("4 hours"));
  await w.restart();
  assert.deepEqual(await after(w, 1), []);
  assert.deepEqual(await after(w, 60), []);
});

test("A tool that is silent for a minute does not end a wait", async (t) => {
  const w = await waits(t);
  assert.deepEqual(await after(w, 15), says("15 minutes"));
  w.state.down = ["paseo"];
  assert.deepEqual(await after(w, 1), []);
  w.state.down = [];
  assert.deepEqual(await after(w, 1), []);
  assert.deepEqual(await after(w, 223), says("4 hours"));
});

test("Ducky forgets a wait whose item is in no list any more after a week", async (t) => {
  const w = await waits(t);
  w.state.agents.length = 0;
  await after(w, 6 * 1440);
  assert.equal(rows(w).length, 1);
  await after(w, 1441);
  assert.deepEqual(rows(w), []);
});

test("Only the devices with both choices are reminded, with a title only where they want it", async (t) => {
  const w = await waits(
    t,
    [10, 0],
    { ...wanted, titles: true },
    { ...wanted, remind: false },
    { ...wanted, agents: false },
    wanted,
  );
  assert.deepEqual((await after(w, 15)).sort(), [
    ...says("15 minutes"),
    ...says("15 minutes · Work"),
  ]);
});

test("A push that fails is not sent again, and a device that left gets nothing more", async (t) => {
  const w = await waits(t);
  const { sendPush } = w.services;
  let sent = 0;
  w.services.sendPush = async () => {
    sent++;
    throw Error("private");
  };
  await w.restart();
  assert.deepEqual(await after(w, 15), []);
  await after(w, 1);
  assert.equal(sent, 1);
  w.services.sendPush = async () => !++sent;
  await w.restart();
  await after(w, 224);
  assert.equal(sent, 2);
  w.services.sendPush = sendPush;
  await w.restart();
  await after(w, 1);
  assert.deepEqual(await after(w, 600), []);
});

// Both reminders, each time that it needs the owner.
async function twice(
  w: Pick<World, "dbPath" | "observe" | "pass" | "state">,
  needs: () => unknown,
  goesOn: () => unknown,
  words: string,
) {
  for (const _ of [1, 2]) {
    until(w, 10);
    await needs();
    await w.observe();
    reminders(w);
    const first = await after(w, 15);
    assert.equal(first.length, 1, JSON.stringify(first));
    assert.ok(first[0].startsWith(words), first[0]);
    const last = await after(w, 240);
    assert.equal(last.length, 1, JSON.stringify(last));
    assert.match(last[0], /, 4 hours$/);
    await goesOn();
    w.pass(1);
    await w.observe();
    assert.deepEqual(rows(w), []);
  }
}

test("A design that is missing twice is two waits, and one whose tool is silent stays the same", async (t) => {
  const s = await approving(t);
  pair(s, wanted);
  await s.start();
  const designer = s.agent(s.ids.design);
  await twice(
    s,
    async () => {
      rmSync(join(s.tree, "specs"), { recursive: true, force: true });
      s.end(designer);
      await s.observe();
      const before = rows(s)[0].since;
      s.state.down = ["paseo"];
      s.pass(1);
      await s.observe();
      s.state.down = [];
      s.pass(1);
      await s.observe();
      assert.equal(rows(s)[0].since, before);
    },
    async () => {
      s.set(designer, { status: "running" });
      // The limit of its agent begins again at the check after this one.
      s.pass(1);
      await s.observe();
    },
    "Design to review, ",
  );
});

test("A planned agent that needs the owner twice is two waits", async (t) => {
  const w = await world(t);
  pair(w, wanted);
  await w.plan("before", loose(w));
  const state = (state: object) => {
    const db = new DatabaseSync(w.dbPath);
    const row = db.prepare("SELECT * FROM plans").get()!;
    db.prepare("UPDATE plans SET record=?").run(
      JSON.stringify({ ...JSON.parse(row.record as string), state }),
    );
    db.close();
  };
  await twice(
    w,
    () => state({ kind: "stopped", reason: "Its task is closed." }),
    () => {
      w.set("before", { status: "running" });
      state({ kind: "waiting" });
    },
    "Planned agent, ",
  );
});

test("A split that needs the owner twice for the same is two waits", async (t) => {
  const s = await splitWorld(t);
  pair(s.w, wanted);
  await s.runs(proposal(part(1), part(2), part(3)));
  const { launchId } = await s.part(1);
  const agent = s.w.agent(launchId);
  await twice(
    s.w,
    async () => {
      s.w.end(agent);
      await s.look();
      // Its last words can still come.
      s.w.pass(20);
    },
    async () => {
      s.w.set(agent, { status: "running" });
      await s.look();
    },
    "Split that needs you, ",
  );
});

test("A step of a plan that needs the owner twice is two waits", async (t) => {
  const l = await leadWorld(t);
  pair(l.w, wanted);
  await l.run([step(1)]);
  const agent = l.w.agent((await l.step(1)).launchId);
  await twice(
    l.w,
    async () => {
      l.w.end(agent);
      await l.look();
      // Its last words can still come.
      l.w.pass(20);
    },
    async () => {
      l.w.set(agent, { status: "running" });
      await l.look();
    },
    "Plan that needs you, ",
  );
});

// What `remind` does with invented pages, a minute after the other.
function direct() {
  const reminders = openReminders(":memory:");
  const subscribed = new Set(["phone"]);
  const sent: string[] = [];
  const more = { answers: true };
  const devices = {
    subscriptions: () =>
      [...subscribed].map((deviceId) => ({
        ...{ deviceId, to: {}, choices: wanted },
      })),
    unsubscribe: (id: string) => void subscribed.delete(id),
  };
  const ducky = {
    ...{ devices, reminders },
    async notify(_: unknown, { body }: Message) {
      if (more.answers) sent.push(body);
      return more.answers;
    },
  } as unknown as Parameters<typeof remind>[0];
  return {
    ...{ more, reminders, subscribed },
    // What the devices hear, with this page and so long after the start.
    async at(minutes: number, data: Partial<Snapshot>) {
      const page = { agents: [], errors: {}, prs: [], tasks: [], ...data };
      const { agents, prs, tasks } = page;
      const lists = { agents, prs, tasks };
      Object.assign(page, {
        ...{ projects: [linked], sources: [source] },
        held: [heldBy(linked.id, lists, page)],
      });
      await remind(ducky, page, start + minutes * 60_000);
      return sent.splice(0);
    },
    time: (minutes: number) => new Date(start + minutes * 60_000).toISOString(),
  };
}

const source: SourceProject = {
  ...{ id: "/work/app", name: "App", repository: "example/app" },
  ...{ orchestrators: ["paseo"], workspaceCount: 0, workspaces: [] },
};

const linked = withServices({
  ...{ id: "p", name: "App", sourceId: "/work/app", workspaceId: "main" },
  ...{ repository: "example/app", workspaceName: "Main" },
  tasks: { tracker: "github" as const },
});

const start = new Date().setHours(10, 0, 0, 0);

const agent = (status: Agent["status"]): Agent => ({
  ...{ id: "a", title: "Work", orchestrator: "paseo", provider: "codex" },
  ...{ canStop: true, canOpen: false, status, unread: false },
  updatedAt: new Date(start).toISOString(),
});

const url = "https://github.com/example/app/pull/7";
const pull = (more: Partial<PR> = {}): PR => ({
  ...{ number: 7, title: "Change", url, branch: "topic", ci: "passed" },
  ...{ review: "approved", mine: true, conflicts: false, unresolved: 0 },
  ...{ mergeState: "allowed", updatedAt: new Date().toISOString() },
  ...{ headRefOid: "a".repeat(40), ...more },
});

const ended = (kind: "ready" | "stopped", at: string) =>
  ({
    ...{ id: "r", projectId: "p", title: "Work", createdAt: at, steps: [] },
    ...{ state: { kind, at, step: "code", reason: "No." }, pull: { url } },
  }) as unknown as ShownRun;

const withRuns = (...runs: ShownRun[]) => ({ workflows: { saved: [], runs } });

test("What a source said before it failed ends no wait", async () => {
  for (const [errors, waits, over] of [
    [
      { paseo: "It does not answer." },
      { agents: [{ ...agent("waiting") }] },
      { agents: [agent("running")] },
    ],
    [
      { github: "It does not answer." },
      { prs: [pull()] },
      { prs: [pull({ ci: "pending", mergeState: undefined })] },
    ],
  ] as [Snapshot["errors"], Partial<Snapshot>, Partial<Snapshot>][]) {
    const d = direct();
    await d.at(0, waits);
    assert.equal(d.reminders.list().length, 1, JSON.stringify(errors));
    await d.at(1, { ...over, errors });
    assert.equal(d.reminders.list().length, 1, JSON.stringify(errors));
    await d.at(2, over);
    assert.deepEqual(d.reminders.list(), []);
  }
});

test("What the owner just acted on keeps its wait, because it can come back after a failure", async () => {
  const d = direct();
  // Nobody knows since when it is ready.
  const prs = [pull()];
  await d.at(0, { prs });
  const on = ["example/app#7"];
  const clicks = [{ id: "c", on, label: "Merges", tone: "running" as const }];
  assert.deepEqual(await d.at(16, { prs, clicks }), []);
  assert.deepEqual(await d.at(17, { prs }), [
    "Pull request that is ready, 17 minutes",
  ]);
});

test("A workflow that ends in another way is a new wait, with the time of that end", async () => {
  const d = direct();
  const first = withRuns(ended("ready", d.time(-20)));
  assert.deepEqual(await d.at(0, first), ["Work that is ready, 20 minutes"]);
  const second = withRuns(ended("stopped", d.time(10)));
  assert.deepEqual(await d.at(11, second), []);
  assert.deepEqual(await d.at(25, second), [
    "Workflow that needs you, 15 minutes",
  ]);
  assert.deepEqual(await d.at(250, second), [
    "Workflow that needs you, 4 hours",
  ]);
  const [row] = d.reminders.list();
  assert.deepEqual([row.first, row.last], [d.time(25), d.time(250)]);
});

test("A pull request is not named beside its workflow", async () => {
  const d = direct();
  const run = withRuns(ended("stopped", d.time(-1)));
  await d.at(0, { prs: [pull()] });
  assert.equal(d.reminders.list().length, 1);
  await d.at(1, { prs: [pull()], ...run });
  assert.deepEqual(
    d.reminders.list().map((r) => r.item),
    ["Workflow:r"],
  );
});

test("A wait that Ducky still saw is kept for a week after that", async () => {
  const d = direct();
  const day = 1440;
  const run = withRuns(ended("ready", d.time(0)));
  for (const n of [0, 3, 6]) await d.at(n * day, run);
  await d.at(12 * day, {});
  assert.equal(d.reminders.list().length, 1);
  await d.at(14 * day, {});
  assert.deepEqual(d.reminders.list(), []);
});

test("A device whose browser dropped the subscription is forgotten", async () => {
  const d = direct();
  d.more.answers = false;
  await d.at(0, withRuns(ended("ready", d.time(-20))));
  assert.equal(d.subscribed.size, 0);
});
