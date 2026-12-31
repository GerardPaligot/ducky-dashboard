import "../testing/setup.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { wholePage } from "./whole-page.fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { chatPrompt, leadJob, noPlans } from "../shared/chat.ts";
import { type ServicesRequest } from "../shared/schema/services.ts";
import { type WorktreeList } from "../shared/schema/worktrees.ts";
import { agentsOff } from "../shared/services.ts";
import { instructionLimit } from "../shared/schema/launch.ts";
import { hasCode, hasList, withoutList } from "../shared/tasks.ts";
import { aloneWorld } from "./alone.fixture.ts";
import { looks, setAnswerer } from "./unblock.fixture.ts";
import { ask, keyOf, setMerger } from "./final.fixture.ts";
import { follow, found, setPlace } from "./local.fixture.ts";
import { after, leadWorld, step, type LeadWorld } from "./roadmaps.fixture.ts";
import { talkPath } from "../shared/talks.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import {
  automatic,
  lead,
  noteOf,
  uuid,
  world,
  type Home,
  type World,
} from "./workflows.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";

// What each service that a project does not have changes for the rest of it.

const onGitHub = "git@github.com:example/app.git";

const change = (w: World, more: Partial<ServicesRequest>) =>
  w.post("projects/services", {
    ...{ projectId: w.project.id, tools: ["paseo", "orca"] },
    tasks: w.project.tasks,
    ...more,
  });

const talk = (w: World, profile?: typeof leadJob) => {
  const request = {
    ...{ type: "start" as const, id: crypto.randomUUID() },
    ...{ projectId: w.project.id, orchestrator: "paseo" as const },
    ...{ provider: "codex" as const, account: "codex" },
    ...{
      bot: { id: uuid(80), instructions: "Be brief." },
      instructions: "Hello",
    },
  };
  const prompt = chatPrompt(w.project, request, false, profile);
  return w.post("chats", { ...request, prompt });
};

const hire = (w: World, kind: "assistant" | "chief") =>
  w.post("bots", {
    type: "save",
    bots: [{ ...w.bots[0], id: uuid(80), name: "Second", kind }],
  });

const whole = (w: { get: World["get"]; dbPath: string }) =>
  wholePage(async (route) => (await w.get(route)).body as Snapshot, w.dbPath);

test("Without an agent tool, nothing starts and the lists are still there", async (t) => {
  const w = await world(t);
  await hire(w, "assistant");
  const saved = await change(w, { tools: [] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const request = w.approved();
  const refused = [
    await w.post("launch", request),
    await talk(w),
    await w.post("written", {
      ...{ id: "work:" + uuid(90), projectId: w.project.id },
      ...{ title: "One", text: "Do it." },
    }),
  ];
  assert.deepEqual(
    refused.slice(0, 2).map(({ body, status }) => [status, body.error]),
    [
      [409, agentsOff],
      [409, agentsOff],
    ],
  );
  assert.equal(refused[2].status, 409);
  assert.deepEqual(w.state.started, []);
  const { projects, tasks, errors } = await whole(w);
  assert.deepEqual(projects![0].services.agents.tools, []);
  assert.ok(tasks.length);
  assert.deepEqual(errors, {});
});

test("Without a list, nobody plans with the Chief of Staff", async (t) => {
  const w = await aloneWorld(t);
  await hire(w, "chief");
  const { body, status } = await talk(w, leadJob);
  assert.deepEqual([status, body.error], [409, noPlans]);
});

test("The work of the owner can end in a pull request, and its merge ends it", async (t) => {
  const w = await aloneWorld(t, {
    ...{ remote: onGitHub, without: {} },
    settings: { openPR: true },
  });
  const l = await w.start("Count the words", "Show how many there are.");
  const [{ prompt }] = l.state.started;
  assert.match(prompt, /> Show how many there are\./);
  assert.doesNotMatch(prompt, /work:/);
  await l.writes();
  assert.equal(await l.at(), "waiting open", await noteOf(l));
  assert.doesNotMatch(l.state.sent.at(-1)!.prompt, /work:|Fixes/);
  await l.opens();
  l.state.pullState = "MERGED";
  await l.observe();
  await l.observe();
  assert.equal((await l.services.readTaskState(l.id))?.state, "complete");
});

test("A code service that comes later changes only the work that starts then", async (t) => {
  const w = await aloneWorld(t, { remote: onGitHub });
  const l = await w.start();
  await l.writes();
  const saved = await change(l, {});
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const [project] = (await whole(l)).projects!;
  assert.equal(project.repository, "example/app");
  await l.commits();
  await l.reviews();
  await l.observe();
  const run = await l.task();
  assert.equal(run.state.kind, "ready", JSON.stringify(run.state));
  assert.ok(run.local!.stays);
  assert.equal(run.pull, undefined);
  // The way back waits until its new work is over, but nothing needs a pull request here.
  assert.equal((await change(l, { code: "none" })).status, 200);
});

test("Work goes on after a first push to GitHub, which sets no origin/HEAD", async (t) => {
  const w = await aloneWorld(t);
  const l = await w.start();
  memory.setOrigin(l.root, onGitHub);
  const saved = await change(l, {});
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await l.writes();
  await l.commits();
  await l.reviews();
  await l.observe();
  const run = await l.task();
  assert.equal(run.state.kind, "ready", JSON.stringify(run.state));
  assert.ok(run.local!.stays);
});

test("A workflow for a pull request does not resume without a code service", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.end(w.agent(request.requestId), { status: "failed" });
  await w.observe();
  const { id, state } = await w.run();
  assert.equal(state.kind, "stopped");
  const saved = await change(w, { code: "none", tasks: withoutList(w.root) });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const { body, status } = await w.post("workflows", { type: "resume", id });
  assert.equal(status, 409);
  assert.match(body.error, /has no code service now/);
});

test("The text of the owner never takes the ID of a task in a list", async (t) => {
  const w = await aloneWorld(t);
  const { status } = await w.post("written", {
    ...{ id: "example/app#1", projectId: w.project.id },
    ...{ title: "One", text: "Do it." },
  });
  assert.equal(status, 400);
});

test("The longest text fits in the prompts", async (t) => {
  const w = await aloneWorld(t);
  const text = "a" + "\n".repeat(instructionLimit.project - 2) + "b";
  const l = await w.start("T".repeat(200), text);
  assert.equal(l.state.started.length, 1);
});

test("Code stays on GitHub while the work of an agent needs it", async (t) => {
  const w = await world(t);
  await w.launch();
  const { body, status } = await change(w, { code: "none" });
  assert.equal(status, 409);
  assert.match(body.error, /^Code cannot change while Ducky works on it/);
});

test("A task list that comes later keeps the work of the owner", async (t) => {
  const w = await aloneWorld(t);
  const l = await w.start();
  l.services.checkTasks = async () => ({});
  const asana = { tracker: "asana", kind: "project", id: "7" } as const;
  const saved = await change(l, { tasks: asana, code: "none" });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await l.writes();
  await l.commits();
  await l.reviews();
  await l.observe();
  assert.equal((await l.task()).state.kind, "ready");
  for (const { prompt } of l.state.started)
    assert.match(prompt, /number of words/);
  const other = await l.post("written", {
    ...{ id: "work:" + uuid(91), projectId: l.project.id },
    ...{ title: "Two", text: "Do it." },
  });
  assert.equal(other.status, 409);
  assert.match(other.body.error, /has a task list now/);
});

test("A restored copy goes on, and starts no agent a second time", async (t) => {
  const w = await aloneWorld(t);
  const l = await w.start();
  await l.writes();
  await l.commits();
  const copy = "alone.sqlite";
  backUp(l.dbPath, copy);
  await l.reviews();
  await l.observe();
  assert.equal((await l.task()).state.kind, "ready");
  const started = l.state.started.length;
  await l.restart(() => void restore(l.dbPath, copy));
  await l.observe();
  assert.equal(l.state.started.length, started);
  const task = (await whole(l)).tasks.find(({ id }) => id === l.id);
  assert.equal(task?.title, "Count the words");
  l.main.merge("ducky/" + l.request.requestId);
  await l.observe();
  assert.equal((await l.task()).local!.done?.by, "branch");
});

test("A restored copy keeps the texts of the owner since the copy", async (t) => {
  const w = await aloneWorld(t);
  const l = await w.start("One", "Do one thing.");
  const copy = "texts.sqlite";
  backUp(l.dbPath, copy);
  assert.equal((await l.post("written/done", { id: l.id })).status, 200);
  const id = "work:" + uuid(94);
  const two = { id, projectId: l.project.id, title: "Two", text: "Do it." };
  assert.equal((await l.post("written", two)).status, 200);
  await l.restart(() => void restore(l.dbPath, copy));
  const open = (await whole(l)).tasks.filter((x) => !x.completed);
  assert.deepEqual(
    open.map((x) => x.title),
    ["Two"],
  );
});

test("A worktree is safe to remove only once the default branch has its work", async (t) => {
  const w = await aloneWorld(t);
  const l = await w.start();
  await l.writes();
  await l.commits();
  await l.reviews();
  await l.observe();
  const own = async () => {
    const { body } = await l.get("worktrees");
    return (body as WorktreeList).worktrees.find((x) => x.id === l.path)!;
  };
  // After a week without activity, only the work itself keeps it.
  assert.equal((await own()).removable, false);
  l.pass(8 * 24 * 60);
  const before = await own();
  assert.equal(before.group, "risk", JSON.stringify(before));
  assert.deepEqual([before.alone, before.commits], [true, 1]);
  const agent = async () =>
    (await whole(l)).agents.find(({ id }) => id === l.author)!;
  assert.deepEqual((await agent()).unpushed?.commits, 1);
  assert.equal((await agent()).progress?.kind, "finished");
  l.main.merge("ducky/" + l.request.requestId);
  await l.observe();
  const after = await own();
  assert.equal(after.commits, 0);
  assert.notEqual(after.group, "risk", JSON.stringify(after));
  assert.deepEqual(l.commands, []);
});

test("A result without a change needs only Done", async (t) => {
  const w = await aloneWorld(t);
  const id = "work:" + uuid(92);
  const text = { title: "Why is it slow?", text: "Find the reason." };
  await w.post("written", { id, projectId: w.project.id, ...text });
  w.tasks.push({ id, url: "", ...text });
  const request = await w.launch({
    ...w.approved({ taskId: id, profile: "investigator" }),
    workflow: undefined,
  });
  assert.match(w.state.started[0].prompt, /> Find the reason\./);
  w.end(w.agent(request.requestId));
  await w.observe();
  const done = await w.post("written/done", { id });
  assert.equal(done.status, 200);
  await w.observe();
  const { completions, tasks } = await whole(w);
  assert.ok(tasks.every((x) => x.id !== id || x.completed));
  assert.ok(completions);
});

const inAsana: Home = {
  tasks: () => ({ tracker: "asana", kind: "project", id: "7" }),
  idOf: (n) => "120000000000000" + n,
  reads: {},
  without: { code: "none" },
};

for (const [how, end] of [
  ["the merge", (l: LeadWorld, id: string) => memory.merge(l.w.root, id)],
  [
    "Done",
    async (l: LeadWorld, id: string) => {
      const run = id.slice("ducky/".length);
      const { status } = await l.w.post("workflows", { type: "done", id: run });
      assert.equal(status, 200);
    },
  ],
] as const)
  test(`A step of a plan starts after ${how} of the one before on this Mac`, async (t) => {
    const l = await leadWorld(t, { on: true }, inAsana);
    const steps = [1, 2].map((n) =>
      step(n, {
        taskId: inAsana.idOf(n),
        ...(n === 2 && { after: after("step-1") }),
      }),
    );
    await l.run(steps);
    assert.equal(await l.states(), "1 working, 2 waiting");
    const { launchId } = await l.step(1);
    const work = follow(l.w, launchId);
    await work.writes();
    await work.commits();
    await work.reviews();
    await l.look();
    // Its work is finished, and nobody merged it.
    assert.equal(await l.states(), "1 ready, 2 waiting");
    await end(l, "ducky/" + launchId);
    await l.look();
    await l.look();
    assert.equal(await l.states(), "1 done, 2 working");
    assert.equal(l.started().length, 3);
  });

test("Another project of the folder can refuse a new place of the code, or follows it", async (t) => {
  const w = await world(t);
  const asana = { tracker: "asana", kind: "project", id: "7" } as const;
  link(w.dbPath, [
    {
      ...{ name: "Board", repository: "example/app", sourceId: w.root },
      ...{ workspaceId: w.root + "/board", workspaceName: "Board" },
      tasks: asana,
    },
  ]);
  const all = async () =>
    (await whole(w)).projects!.map((p) => [hasList(p), hasCode(p)]);
  assert.deepEqual(await all(), [
    [true, true],
    [true, true],
  ]);
  const second = (await whole(w)).projects!.find((p) => p.id !== w.project.id)!;
  const move = (code: "none" | undefined, projectId: string, tasks: object) =>
    w.post("projects/services", {
      ...{ projectId, tools: ["paseo", "orca"], tasks, code },
    });
  // The first one has the issues of the repository.
  const refused = await move("none", second.id, asana);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /GitHub Issues.* need the code there too/);
  assert.ok((await all()).every(([, code]) => code));
  const own = { tracker: "asana", kind: "project", id: "8" };
  assert.equal((await move(undefined, w.project.id, own)).status, 200);
  assert.equal((await move("none", second.id, asana)).status, 200);
  assert.ok((await all()).every(([, code]) => !code));
  assert.equal((await move(undefined, w.project.id, own)).status, 200);
  assert.ok((await all()).every(([, code]) => code));
});

for (const isPublic of [true, false])
  test(`What the owner wrote ${isPublic ? "stays out of a review that a pull request can show" : "can be in a review that stays on this Mac"}`, async (t) => {
    const w = await aloneWorld(t, {
      settings: automatic,
      ...(isPublic && { remote: onGitHub, without: {} }),
    });
    if (isPublic) {
      await setPlace(w, { summary: true });
      w.state.inDucky = { summary: true };
    }
    const l = await w.start("Prepare the sample partner page");
    await l.writes();
    await l.commits();
    assert.equal(await l.at(), "waiting review", await noteOf(l));
    const { body, status } = await l.sends([
      found("It is for “Prepare the sample partner page”."),
    ]);
    assert.equal(status, isPublic ? 400 : 200, JSON.stringify(body));
    if (!isPublic) return;
    const { prompt } = l.state.started.at(-1)!;
    assert.match(prompt, /or the task that the owner wrote/);
    assert.match(body.problems[0].problem, /the title of a task/);
  });

test("The conversation of work on this Mac says the same after a code service came", async (t) => {
  const w = await aloneWorld(t, {
    ...{ remote: onGitHub, settings: { final: lead } },
  });
  await setMerger(w, "lead");
  const l = await w.start();
  await l.writes();
  assert.equal((await change(l, {})).status, 200);
  // Its tool lost the conversation, so another one takes its place.
  const [{ requestId }] = l.state.talks;
  l.state.agents = l.state.agents.filter((a) => a.id !== l.agent(requestId));
  l.pass(30);
  await l.commits();
  await l.reviews();
  for (const _ of [1, 2, 3]) await l.observe();
  assert.equal(l.state.talks.length, 2);
  const { prompt } = l.state.talks.at(-1)!;
  assert.match(prompt, /from its start to its end/);
  assert.doesNotMatch(prompt, /example\/app|merge\b.*GitHub/);
  const seen = await ask(l, undefined, keyOf(prompt), talkPath);
  assert.equal(seen.body.project.whoMerges, "The owner");
});

test("A look at an agent on this Mac names no GitHub after a code service came", async (t) => {
  const w = await aloneWorld(t, {
    ...{ remote: onGitHub, settings: { final: lead } },
  });
  await setAnswerer(w, "lead");
  const l = await w.start();
  await l.writes();
  assert.equal((await change(l, {})).status, 200);
  l.says("Two tests fail at random. Must I run them again?");
  for (const _ of [1, 2, 3]) await l.observe();
  const [{ prompt }] = looks(l);
  assert.match(prompt, /and fetch nothing/);
  assert.doesNotMatch(prompt, /example\/app/);
});
