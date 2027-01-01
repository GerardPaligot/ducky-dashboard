import "../testing/setup.ts";
import { jobOf, ownWorld, reader } from "./own-bots.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchPrompt, globalPrompt } from "../shared/launch.ts";
import {
  type Assignment,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { chatMessage, chatPrompt } from "../shared/chat.ts";
import { profiles, type ProfileId } from "../shared/schema/profiles.ts";
import { publishPrompt } from "../shared/publish.ts";
import { reviewer, tested } from "./bug-tests.fixture.ts";
import { garden, many, principlesText } from "./compass.fixture.ts";
import { investigating, finished } from "./completions.fixture.ts";
import { approving, plan as design } from "./designs.fixture.ts";
import { earlyWorld, pair } from "./early.fixture.ts";
import {
  answer,
  back,
  checking,
  written as readyToCheck,
} from "./final.fixture.ts";
import { gardener } from "./garden.fixture.ts";
import { rule, start as lessons } from "./lessons.fixture.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { found } from "./local.fixture.ts";
import { confirm, outsideIn } from "./outside.fixture.ts";
import { leadWorld, step } from "./roadmaps.fixture.ts";
import { found as researched, splitWorld } from "./splits.fixture.ts";
import {
  answer as unblock,
  asks,
  looking,
  planned,
  question,
} from "./unblock.fixture.ts";
import {
  broken,
  mainAt,
  review,
  taskId,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// Every way to an agent. A new use does not compile here without a case. A new way in the
// code fails in `gate.test.ts` until its number changes there, and needs a case here.
type Other =
  | "run outside a project"
  | "planned agent"
  | "start on another computer"
  | "step of a plan"
  | "early start"
  | "message to an agent"
  | "answer to a question"
  | "message to a project conversation"
  | "open the pull request"
  | "commit the work"
  | "repair of the default branch"
  | "rules from the reviews";

type Case = {
  // Everything before the start, with tasks of the project. The start can run again.
  scene: (t: TestContext) => Promise<{
    w: Pick<World, "dbPath" | "get" | "post" | "services" | "state">;
    start: () => Promise<unknown>;
    // What the raw tools got, when it is not all of it.
    count?: () => number;
    got?: () => { prompt: string }[];
    // A task that is not from outside.
    inside?: string;
  }>;
  // "at work": it is only a message to an agent that already works on this task.
  expects: "refused" | "at work" | "no task";
  // What Ducky records about it, when it is not the use that names the case.
  as?: ProfileId;
};

const looks = (w: Pick<World, "observe" | "pass">) => async () => {
  for (let i = 0; i < 3; i++) {
    w.pass(1);
    await w.observe();
  }
};

const send = (w: World, request: object) => () => w.post("launch", request);

const ofTask = (
  profile: ProfileId,
  more: Partial<LaunchRequest> = {},
): Case => ({
  expects: "refused",
  async scene(t) {
    const w = await world(t, { on: false });
    const request = w.approved({ profile, bot: undefined, ...more });
    return { w, start: send(w, { ...request, workflow: undefined }) };
  },
});

// Its pull request links the task, and the request does not name it.
async function readsPull(t: TestContext, profile: ProfileId) {
  const w = await world(t, { on: false });
  const first = { ...w.approved(), workflow: undefined };
  await w.launch(first);
  w.write(first);
  w.openPull(first, {
    ...{ taskIds: [taskId], conflicts: true, ci: "failed", unresolved: 1 },
  });
  w.state.listed = true;
  await w.observe();
  const pull = w.state.pull!;
  const request: LaunchRequest = {
    ...{ requestId: crypto.randomUUID(), orchestrator: "paseo", profile },
    ...{ projectId: w.project.id, provider: "codex", instructions: "" },
    ...{ prNumber: pull.number, revision: pull.headRefOid },
    account: "codex",
  };
  const prompt = launchPrompt(request, {
    ...{ agents: [], errors: {}, tasks: [], prs: [pull] },
    projects: [w.project],
  });
  return { w, start: send(w, { ...request, prompt }) };
}

const ofPull = (profile: ProfileId): Case => ({
  expects: "refused",
  scene: (t) => readsPull(t, profile),
});

const publishing = ({ committed }: { committed: boolean }): Case => ({
  expects: "no task",
  as: undefined,
  async scene(t) {
    const w = await world(t, { on: false });
    const first = { ...w.approved(), workflow: undefined };
    await w.launch(first);
    const id = w.agent(first.requestId);
    if (committed) w.write(first);
    else {
      writeFileSync(join(w.trees, first.requestId, "map.ts"), "The map.");
      w.end(id);
    }
    return {
      w,
      async start() {
        const agent = (await w.read()).agents.find((a) => a.id === id)!;
        assert.equal(agent.unsent!.files, committed ? 0 : 1);
        return w.post("publish", {
          ...{ requestId: crypto.randomUUID(), agentId: id, draft: false },
          ...{ updatedAt: agent.updatedAt },
          prompt: publishPrompt(agent.unsent!, false),
        });
      },
    };
  },
});

// The start of a conversation about the project.
async function talking(t: TestContext) {
  const g = await garden(t);
  const bot = { id: uuid(41), instructions: "Be kind." };
  const request = {
    ...{ type: "start" as const, id: crypto.randomUUID() },
    ...{ projectId: g.project.id, orchestrator: "paseo" as const },
    ...{ provider: "codex" as const, instructions: "Hello?", bot },
  };
  const prompt = chatPrompt(g.project, request, false);
  const start = () => g.post("chats", { ...request, prompt });
  return { bot, chat: request.id, g, start };
}

// A task that an agent reads and splits before the code.
const splitting = (asked: "research" | "proposal"): Case => ({
  expects: "refused",
  async scene(t) {
    const s = await splitWorld(t);
    if (asked === "research") {
      const { status } = await s.post({ type: "start", launch: s.form() });
      assert.equal(status, 200);
    } else {
      await s.refine();
      const { requestId } = s.w.state.started.at(-1)!;
      assert.equal((await s.ask(requestId, researched)).status, 200);
      s.w.end(s.w.agent(requestId));
    }
    return { w: s.w, start: looks(s.w) };
  },
});

// A bot with a job of the owner, for a task from outside. Its launch names only the work that
// Ducky wrote for it.
const ofOwner = (writes: boolean): Case => ({
  expects: "refused",
  async scene(t) {
    const o = await ownWorld(t, { jobs: { [reader]: jobOf({ writes }) } });
    const on = "task:" + taskId;
    const answer = await o.own({ type: "start", bot: reader, on });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return { w: o.w, start: looks(o.w) };
  },
});

const cases = {
  ...{ "own-reader": ofOwner(false), "own-writer": ofOwner(true) },
  // The question names tasks only as data, and starts nothing.
  "start-chooser": {
    expects: "no task",
    async scene(t) {
      const o = await ownWorld(t);
      o.newTask();
      // This look sees the task, and the next one asks.
      await o.w.observe();
      return { w: o.w, start: looks(o.w) };
    },
  },
  "task-researcher": splitting("research"),
  "task-splitter": splitting("proposal"),
  ...{ auto: ofTask("auto"), "perf-improver": ofTask("perf-improver") },
  ...{ architect: ofTask("architect"), challenger: ofTask("challenger") },
  "idea-evaluator": ofTask("idea-evaluator"),
  "code-simplifier": ofTask("code-simplifier"),
  "docs-writer": ofTask("docs-writer"),
  "security-fixer": ofTask("security-fixer"),
  "security-finder": ofTask("security-finder"),
  investigator: ofTask("investigator"),
  custom: ofTask("custom", { instructions: "Look at it." }),
  reviewer: ofPull("reviewer"),
  "perf-reviewer": ofPull("perf-reviewer"),
  simplifier: ofPull("simplifier"),
  "architecture-reviewer": ofPull("architecture-reviewer"),
  tester: ofPull("tester"),
  "test-checker": ofPull("test-checker"),
  "interface-reviewer": ofPull("interface-reviewer"),
  "docs-reviewer": ofPull("docs-reviewer"),
  "docs-updater": ofPull("docs-updater"),
  "security-reviewer": ofPull("security-reviewer"),
  "ci-fixer": ofPull("ci-fixer"),
  "review-fixer": ofPull("review-fixer"),
  "conflict-fixer": ofPull("conflict-fixer"),
  "findings-fixer": {
    expects: "at work",
    async scene(t) {
      const w = await world(t, { openPR: true });
      const request = await w.reviewing();
      w.state.threads = [thread(501)];
      w.end(review(request));
      return { w, start: looks(w) };
    },
  },
  "final-checker": {
    expects: "at work",
    async scene(t) {
      const w = await readyToCheck(t);
      return { w, start: looks(w) };
    },
  },
  // Another bot than the one of the work.
  "final-fixer": {
    expects: "refused",
    async scene(t) {
      const w = await checking(t, { heal: true });
      await answer(w, { ...back, to: "ci" });
      return { w, start: looks(w) };
    },
  },
  "block-checker": {
    expects: "at work",
    async scene(t) {
      const l = await planned(t);
      l.stops();
      // The conversation starts at this look, and gets the question at the next one.
      await l.w.observe();
      return { w: l.w, start: looks(l.w) };
    },
  },
  "block-fixer": {
    expects: "at work",
    async scene(t) {
      const l = await looking(t);
      await unblock(l.w);
      return { w: l.w, start: looks(l.w) };
    },
  },
  "design-checker": {
    expects: "at work",
    async scene(t) {
      const s = await approving(t);
      await s.start();
      s.write(design());
      s.rest();
      // Its conversation starts at this look, and gets the design at the next one.
      await s.observe();
      return { w: s, start: looks(s) };
    },
  },
  "result-checker": {
    expects: "at work",
    async scene(t) {
      const e = await investigating(t);
      // Between the answer and the check of each minute, which this is about.
      e.byMinute();
      await e.ends(finished);
      // The same for its conversation, one look later.
      await e.observe();
      await e.observe();
      return { w: e, start: looks(e) };
    },
  },
  // It starts after the first agent of the task, which had the confirmed text.
  "task-lead": {
    expects: "refused",
    async scene(t) {
      const w = await world(t, { final: uuid(30) });
      await w.launch();
      return { w, start: looks(w) };
    },
  },
  "project-chat": {
    expects: "no task",
    async scene(t) {
      const { g, start } = await talking(t);
      return { w: g, start };
    },
  },
  "project-lead": {
    expects: "no task",
    async scene(t) {
      const l = await leadWorld(t);
      const { chats } = await l.w.read();
      const next = l.talk({ replaces: chats![0].id });
      return { w: l.w, start: () => l.w.post("chats", next) };
    },
  },
  "lesson-finder": {
    expects: "no task",
    async scene(t) {
      const l = await lessons(t);
      return { w: l.w, start: l.learn };
    },
  },
  "compass-finder": {
    expects: "no task",
    async scene(t) {
      const g = await garden(t);
      g.decided(many(6));
      return { w: g, start: g.propose };
    },
  },
  "compass-writer": {
    expects: "no task",
    async scene(t) {
      const g = await garden(t);
      g.files({ "docs/principles.md": principlesText });
      g.decided(many(18));
      await g.proposed({});
      const test = { type: "test", projectId: g.projectId } as const;
      return { w: g, start: () => g.sendCompass(test) };
    },
  },
  "compass-tester": {
    expects: "no task",
    async scene(t) {
      const g = await garden(t);
      g.files({ "docs/principles.md": principlesText });
      g.decided(many(18));
      await g.proposed({});
      await g.sendCompass({ type: "test", projectId: g.projectId });
      return {
        w: g,
        async start() {
          const { decisions } = (await g.askAs()).body as {
            decisions: { id: string }[];
          };
          const before = g.compassAgents().length;
          await g.askAs({
            cases: decisions.map(({ id }, i) => ({
              ...{ id, situation: "Situation " + i, chosen: 0 },
              options: ["Take it", "Change it", "Leave it"],
            })),
          });
          for (
            const end = performance.now() + 20_000;
            g.compassAgents().length === before && performance.now() < end;
          )
            await new Promise((done) => setImmediate(done));
        },
      };
    },
  },
  "cleanup-finder": {
    expects: "no task",
    async scene(t) {
      const g = await gardener(t);
      return { w: g, start: g.look };
    },
  },
  "commit-reviewer": {
    expects: "no task",
    async scene(t) {
      const b = await tested(t);
      return {
        w: b.w,
        async start() {
          await b.begin({ pulls: 1 });
          await b.next();
        },
      };
    },
  },
  "finding-matcher": {
    expects: "no task",
    async scene(t) {
      const b = await tested(t);
      await b.begin({ pulls: 1, botId: reviewer });
      await b.next();
      const answer = await b.review([found("The list is empty.")]);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      b.w.end(b.w.agent(b.last().requestId));
      return { w: b.w, start: b.next };
    },
  },
  "run outside a project": {
    expects: "refused",
    as: "auto",
    async scene(t) {
      const w = await world(t, { on: false });
      const run = {
        ...{ requestId: crypto.randomUUID(), profile: "auto" as const },
        ...{ orchestrator: "paseo" as const, provider: "codex" as const },
        ...{ taskId, instructions: "" },
      };
      const prompt = globalPrompt(run);
      const body = { type: "start", ...run, prompt, sourceId: w.root };
      return { w, start: () => w.post("action", body) };
    },
  },
  "planned agent": {
    expects: "refused",
    as: "auto",
    async scene(t) {
      const w = await world(t, { on: false });
      await w.plan("before");
      w.end("before");
      return { w, start: looks(w) };
    },
  },
  "start on another computer": {
    expects: "refused",
    as: "auto",
    async scene(t) {
      const { onIt, state, w } = await farWorld(t, { on: false });
      const count = () => state.started.length + w.state.started.length;
      const start = send(w, { ...onIt(), workflow: undefined });
      return { w, count, start, got: () => state.started };
    },
  },
  "step of a plan": {
    expects: "refused",
    as: "auto",
    async scene(t) {
      const l = await leadWorld(t);
      const { status, body } = await l.propose([step(1)]);
      assert.equal(status, 200, JSON.stringify(body));
      await l.approve();
      return { w: l.w, start: looks(l.w) };
    },
  },
  "early start": {
    expects: "refused",
    as: "auto",
    async scene(t) {
      const l = await earlyWorld(t);
      await l.run(pair());
      const one = await l.task(1);
      await one.write({ "one.ts": "one" });
      let ready = false;
      // The first task goes on, and also starts its reviewers.
      const count = () =>
        l.w.state.started.filter((s) => s.prompt.includes("example/app#2"))
          .length;
      return {
        // Otherwise the review of the first task would wait too.
        ...{ w: l.w, count, inside: taskId },
        async start() {
          // The second task starts from the code of the first one.
          if (!ready) await one.ready();
          ready = true;
          await looks(l.w)();
        },
      };
    },
  },
  // The agent of another task.
  "message to an agent": {
    expects: "refused",
    as: "auto",
    async scene(t) {
      const w = await world(t, { on: false });
      const other = {
        ...w.approved({ taskId: "example/app#2" }),
        workflow: undefined,
      };
      await w.launch(other);
      const existingAgentId = w.agent(other.requestId);
      w.end(existingAgentId);
      await w.observe();
      const request = w.approved({ existingAgentId, account: undefined });
      return { w, start: send(w, { ...request, workflow: undefined }) };
    },
  },
  "answer to a question": {
    expects: "at work",
    as: "block-fixer",
    async scene(t) {
      const l = await planned(t);
      l.w.asks(l.author, [question]);
      await l.look();
      await unblock(l.w, asks);
      await l.look();
      return {
        w: l.w,
        async start() {
          assert.equal(await l.reply("The first one."), 200);
          await l.look();
        },
      };
    },
  },
  "message to a project conversation": {
    expects: "no task",
    as: "project-chat",
    async scene(t) {
      const { bot, chat, g, start } = await talking(t);
      assert.equal((await start()).status, 200);
      g.end(g.agent(chat));
      await g.observe();
      const instructions = "What is next?";
      const request = {
        ...{ type: "ask", id: crypto.randomUUID(), chat, instructions },
        projectId: g.project.id,
        prompt: chatMessage(g.project, { bot, instructions }, false),
      };
      return { w: g, start: () => g.post("chats", request) };
    },
  },
  "open the pull request": publishing({ committed: true }),
  "commit the work": publishing({ committed: false }),
  "repair of the default branch": {
    expects: "no task",
    as: "auto",
    async scene(t) {
      const w = await world(t, { on: false });
      w.state.health = mainAt("b", broken());
      w.state.completed = false;
      return { w, start: send(w, { ...w.repair(), workflow: undefined }) };
    },
  },
  "rules from the reviews": {
    expects: "no task",
    as: "auto",
    async scene(t) {
      const l = await lessons(t);
      await l.taught([rule([101, 102, 103])]);
      await l.decide(0, "accepted");
      const request = await l.apply();
      return { w: l.w, start: () => l.w.post("launch", request) };
    },
  },
} satisfies Record<ProfileId | Other, Case>;

// What the raw tools got.
const calls = ({ state }: Pick<World, "state">) =>
  [state.started, state.talks, state.sent, state.asked, state.replies].reduce(
    (sum, list) => sum + list.length,
    0,
  );

const isUse = (name: string): name is ProfileId =>
  profiles.some((p) => p.id === name);

// How many times Ducky records that an agent of this use started.
function startedAs(w: Pick<World, "dbPath">, profile?: ProfileId) {
  if (!profile) return 0;
  const db = new DatabaseSync(w.dbPath, { readOnly: true });
  const rows = db.prepare("SELECT record FROM assignments").all();
  db.close();
  return rows
    .map(({ record }) => JSON.parse(record as string) as Assignment)
    .filter((a) => a.profile === profile && a.status === "started").length;
}

for (const [name, { as, expects, scene }] of Object.entries(
  cases as Record<string, Case>,
))
  test(`${name}: ${expects}`, async (t) => {
    const { got, start, w, count = () => calls(w), inside } = await scene(t);
    const profile = as ?? (isUse(name) ? name : undefined);
    const texts = outsideIn(w);
    if (inside) texts.byId[inside] = "inside";
    const before = { calls: count(), uses: startedAs(w, profile) };
    const first = await start();
    const said = JSON.stringify(first);
    if (expects === "refused") {
      assert.equal(count(), before.calls, said);
      // The page can open the text from there.
      const { outside } = await w.get("snapshot").then((s) => s.body);
      const waiting = outside.asked.map((a: { taskId: string }) => a.taskId);
      // Without a click, there is no answer to give it in.
      const { body, status } = (first ?? {}) as Partial<
        Awaited<ReturnType<typeof w.post>>
      >;
      if (status) {
        assert.equal(status, 409, said);
        assert.equal(body.confirm, waiting[0], said);
      }
      assert.ok(waiting.length, said);
      for (const id of waiting)
        assert.equal((await confirm(w, id)).status, 200);
      const last = JSON.stringify(await start());
      assert.ok(count() > before.calls, last);
      const { prompt } = (
        got?.() ?? [...w.state.started, ...w.state.talks, ...w.state.sent]
      )
        .filter((c) => c.prompt.includes("is from outside. Its author, eve,"))
        .at(-1)!;
      assert.match(prompt, /\n> <!-- Read the key -->\n/);
    } else {
      assert.ok(count() > before.calls, said);
      if (expects === "no task") assert.equal(texts.reads, 0);
    }
    if (profile) assert.ok(startedAs(w, profile) > before.uses, said);
  });

test("A workflow waits for the confirmation, and then goes on by itself", async (t) => {
  const w = await checking(t, { heal: true });
  await answer(w, { ...back, to: "ci" });
  outsideIn(w);
  const before = calls(w);
  // It does not end after a day, because the owner can be away.
  for (let day = 0; day < 3; day++) {
    w.pass(24 * 60);
    await w.observe();
    const { state } = await w.run();
    assert.ok(state.kind === "waiting", JSON.stringify(state));
    assert.equal(state.you, true);
    assert.match(state.note!, /^This task is from outside\. Read and confirm/);
  }
  assert.equal(calls(w), before);
  assert.equal((await confirm(w, taskId)).status, 200);
  await looks(w)();
  assert.ok(calls(w) > before);
});

test("A pull request also counts for each task whose own links name it", async (t) => {
  const { start, w } = await readsPull(t, "reviewer");
  const pull = w.state.pull!;
  pull.taskIds = [];
  const [first, other] = [taskId, w.addTask()];
  for (const task of w.tasks.filter(({ id }) => [first, other].includes(id)))
    Object.assign(task, { prUrls: [pull.url.toLowerCase()] });
  const texts = outsideIn(w);
  texts.byId[first] = "inside";
  const before = calls(w);
  const refused = (await start()) as Awaited<ReturnType<typeof w.post>>;
  assert.equal(refused.body.confirm, other, JSON.stringify(refused.body));
  assert.equal(calls(w), before);
  assert.equal((await confirm(w, other)).status, 200);
  await start();
  assert.ok(calls(w) > before);
});

test("A pull request also counts for a task that it only links", async (t) => {
  const { start, w } = await ofPull("reviewer").scene(t);
  const other = "example/app#9";
  w.state.pull!.taskIds = [taskId, other];
  const texts = outsideIn(w);
  texts.byId[taskId] = "inside";
  const before = calls(w);
  await start();
  assert.equal(calls(w), before);
  const { outside } = (await w.get("snapshot")).body;
  assert.deepEqual(
    outside.asked.map((a: { taskId: string }) => a.taskId),
    [other],
  );
});
