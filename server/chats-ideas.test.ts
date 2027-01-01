import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canCreateIssues, chatMessage, leadJob } from "../shared/chat.ts";
import { askIdea, ideaLimit, ideaMethod, notNow } from "../shared/ideas.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { instructionLimit, promptLimit } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { inMain, talks, world, type World } from "./chats.fixture.ts";
import { principlesText } from "./compass.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { fixture, type Fixture } from "./worktrees.fixture.ts";

const idea = "Show the price in the list.";

// What the dialog sends to a conversation that is open.
const askOf = (
  w: World,
  chat: string,
  { words = idea, of = w.linked, allowed = false, bot = w.bot as Bot } = {},
) => {
  const instructions = askIdea(words);
  return {
    ...{ type: "ask", id: crypto.randomUUID(), projectId: of.id, chat },
    instructions,
    prompt: chatMessage(of, { bot, instructions }, allowed),
  };
};

type Row = { id: string; status: string; updatedAt: string };

// An Assistant with a conversation that the owner linked, which never got the rules.
async function open(t: TestContext, f: Fixture = fixture(), agent = "mine") {
  if (agent === "mine") talks(f, agent);
  const w = await world(t, f);
  const linked = w.link(agent, { botId: w.bot.id });
  assert.equal((await w.send(linked)).status, 200);
  const change = (more: Partial<Row>) =>
    Object.assign(
      (f.paseo.agents as Row[]).find((a) => a.id === agent)!,
      more,
    );
  return { w, f, chat: linked.id, change };
}

const refusal = async (w: World, body: unknown) => {
  const { status, body: answer } = await w.send(body);
  return [status, answer.error];
};

test("An idea starts a conversation once, with the method in its rules", async (t) => {
  const w = await world(t);
  const start = w.start({ instructions: askIdea(idea) });
  const both = await Promise.all([w.send(start), w.send(start)]);
  assert.deepEqual(
    both.map((r) => r.status),
    [200, 200],
  );
  assert.equal(w.f.state.writes.length, 1);
  const prompt = w.f.state.writes[0].at(-1)!;
  assert(prompt.includes(ideaMethod(true)));
  assert(prompt.endsWith("\nBe brief.\n" + askIdea(idea)));
  // Another device still showed no conversation, then it finds this one.
  assert.equal(
    (await w.send({ ...start, id: crypto.randomUUID() })).status,
    409,
  );
  const agent = (w.f.paseo.agents as Row[]).find((a) => a.id === "new-1")!;
  Object.assign(agent, { status: "idle", updatedAt: "2026-01-02" });
  assert.deepEqual(await refusal(w, askOf(w, start.id)), [
    409,
    "Ducky already sent these words to this conversation. Read it in Paseo. If they are not there, write them there.",
  ]);
  assert.equal(w.f.state.writes.length, 1);
});

for (const orchestrator of ["paseo", "orca"] as const)
  test(`An idea goes to an open ${orchestrator} conversation with the rules of today`, async (t) => {
    const f = fixture();
    f.orca.rows[0].agents.push(f.orcaAgent("chat"));
    const { w, chat } = await open(
      t,
      f,
      orchestrator === "orca" ? "chat" : "mine",
    );
    const ask = askOf(w, chat);
    const answers = await Promise.all([w.send(ask), w.send(ask)]);
    for (const { status, body } of answers)
      assert.deepEqual([status, body.assignment.status], [200, "started"]);
    assert.equal(f.state.writes.length, 1);
    assert.equal(f.state.writes[0][orchestrator === "orca" ? 1 : 0], "send");
    const [sent] = f.state.writes;
    assert.equal(sent.at(-1), ask.prompt);
    for (const part of [ideaMethod(true), "Never create, edit or delete", idea])
      assert(ask.prompt.includes(part), part);
    // It is the same conversation, and still about no task.
    assert.equal((await w.chat())?.id, chat);
    assert.deepEqual(await w.pairs(), [
      [w.bot.id, sent.at(-2)!.split(":").at(-1)],
    ]);
  });

test("The same words never arrive twice, and another idea does", async (t) => {
  const { w, f, chat, change } = await open(t);
  const both = await Promise.all([
    w.send(askOf(w, chat)),
    w.send(askOf(w, chat)),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  // Paseo does not show yet that its agent works.
  assert.match(
    (await refusal(w, askOf(w, chat, { words: "B" })))[1],
    /not started on the last message/,
  );
  // The turn is over, and an older page still has the idea.
  change({ updatedAt: "2026-01-02" });
  assert.match(
    (await refusal(w, askOf(w, chat)))[1],
    /already sent these words/,
  );
  assert.equal((await w.send(askOf(w, chat, { words: "B" }))).status, 200);
  assert.equal(f.state.writes.length, 2);
});

test("An agent that works or waits gets nothing, and the page can send again", async (t) => {
  const { w, f, chat, change } = await open(t);
  const ask = askOf(w, chat);
  for (const [status, says] of [
    ["running", /This teammate works now.* Ducky sent nothing\.$/],
    ["waiting", /This teammate waits for you in Paseo.* Ducky sent nothing\.$/],
  ] as const) {
    change({ status });
    const [code, error] = await refusal(w, ask);
    assert.equal(code, 409);
    assert.match(error, says);
  }
  assert.deepEqual(f.state.writes, []);
  change({ status: "idle" });
  assert.equal((await w.send(ask)).status, 200);
  assert.equal(f.state.writes.length, 1);
});

test("An idea comes with the principles of today, as a start does", async (t) => {
  const { w, f, chat } = await open(t);
  const path = "docs/principles.md";
  mkdirSync(join(f.root, "docs"), { recursive: true });
  writeFileSync(join(f.root, path), principlesText);
  memory.add(f.root, path);
  const commit = memory.commit(f.root, "Principles");
  memory.setRef(f.root, "refs/remotes/origin/main", commit);
  const ask = askOf(w, chat);
  assert.equal((await w.send(ask)).status, 200);
  const sent = f.state.writes[0].at(-1)!;
  assert(sent.startsWith(ask.prompt + "\n"));
  assert(sent.includes(`git show '${commit}:${path}'`));
});

test("An idea goes to its conversation while another agent works in the main folder", async (t) => {
  const { w, f, chat } = await open(t);
  f.paseo.agents.push(inMain(f, "writer", { status: "running" }));
  assert.equal((await w.agent("mine"))?.reusable, false);
  assert.equal((await w.send(askOf(w, chat))).status, 200);
  assert.equal(f.state.writes.length, 1);
});

test("An idea needs a request, a project and a tool that still fit", async (t) => {
  const { w, f, chat } = await open(t);
  const ask = askOf(w, chat);
  // This conversation is of another project in the same folder.
  assert.equal((await w.send(askOf(w, chat, { of: w.other() }))).status, 409);
  assert.equal((await w.send(ask)).status, 200);
  const words = { ...askOf(w, chat, { words: "B" }), id: ask.id };
  assert.deepEqual(await refusal(w, words), [
    409,
    "This request ID was already used.",
  ]);
  const { status } = await w.post("projects/services", {
    ...{ projectId: w.linked.id, tools: ["orca"], tasks: w.linked.tasks },
  });
  assert.equal(status, 200);
  assert.match(
    (await refusal(w, askOf(w, chat, { words: "B" })))[1],
    /does not use Paseo any more/,
  );
  assert.equal(f.state.writes.length, 1);
});

test("A tool that hides the project does not say that the conversation is gone", async (t) => {
  const { w, f, chat } = await open(t);
  f.paseo.projects = f.paseo.projects.slice(1);
  f.paseo.workspaces = f.paseo.workspaces.slice(2);
  assert.deepEqual(await refusal(w, askOf(w, chat)), [
    409,
    "Paseo does not list this project. Ducky sent nothing.",
  ]);
  assert.deepEqual(f.state.writes, []);
});

test("The page knows which idle conversation gets nothing, before the owner writes", async (t) => {
  const { w, f, chat, change } = await open(t);
  const reason =
    "Paseo cannot send a message to this conversation. Write it there.";
  const says = async () =>
    notNow((await w.read()).agents.find((a) => a.chat === w.linked.id)!);
  assert.equal(await says(), undefined);
  // In the background, or with a tool that Ducky does not know.
  for (const more of [{ background: true }, { provider: "" }]) {
    change({ background: false, provider: "codex", ...more } as Partial<Row>);
    assert.equal(await says(), reason);
    assert.deepEqual(await refusal(w, askOf(w, chat)), [
      409,
      reason + " Ducky sent nothing.",
    ]);
  }
  assert.deepEqual(f.state.writes, []);
});

test("Orca sends nothing to a terminal", async (t) => {
  const f = fixture();
  f.orca.rows[0].agents.push(f.orcaAgent("chat"));
  const { run } = f.orca;
  f.orca.run = async (args) =>
    args[0] === "agent" && args[1] === "list"
      ? ({
          truncated: false,
          agents: [{ orcaSessionId: "chat", kind: "terminal" }],
        } as never)
      : run(args);
  const { w, chat } = await open(t, f, "chat");
  // The page knows it before the owner writes.
  const { agents } = await w.read();
  assert.equal(
    notNow(agents.find((a) => a.chat)!),
    "Orca cannot send a message to this conversation. Write it there.",
  );
  assert.deepEqual(await refusal(w, askOf(w, chat)), [
    409,
    "Orca cannot send a message to this conversation. Write it there. Ducky sent nothing.",
  ]);
  assert.deepEqual(f.state.writes, []);
});

test("A lost answer is not sent again, also from a new form", async (t) => {
  const { w, f, chat } = await open(t);
  f.state.fails = true;
  const ask = askOf(w, chat);
  for (let n = 0; n < 2; n++) {
    const { status, body } = await w.send(ask);
    assert.deepEqual([status, body.assignment.status], [200, "uncertain"]);
  }
  assert.match(
    (await refusal(w, askOf(w, chat)))[1],
    /If they are not there, write them there/,
  );
  assert.equal(f.state.writes.length, 1);
  assert.equal((await w.send({ ...ask, instructions: "Other" })).status, 409);
});

test("A conversation that is gone, replaced or without a teammate gets nothing", async (t) => {
  const { w, f, chat } = await open(t);
  const plain = w.link("mine", { replaces: chat });
  await w.send(w.unlink(chat));
  assert.equal((await w.send(askOf(w, chat))).status, 409);
  await w.send({ ...plain, replaces: undefined });
  assert.equal((await w.send(askOf(w, plain.id))).status, 409);
  const given = w.link("mine", { botId: w.bot.id, replaces: plain.id });
  assert.equal((await w.send(given)).status, 200);
  f.state.paseoDown = true;
  assert.notEqual((await w.send(askOf(w, given.id))).status, 200);
  f.state.paseoDown = false;
  f.paseo.agents = [];
  assert.equal((await w.send(askOf(w, given.id))).status, 404);
  // A new conversation can take its place, with the same words.
  const start = w.start({ instructions: askIdea(idea), replaces: given.id });
  assert.equal((await w.send(start)).status, 200);
  assert.equal(f.state.writes.length, 1);
});

test("What changes while a message waits for its turn holds it back", async (t) => {
  const f = fixture();
  f.orca.accounts = [{ id: "one", provider: "codex", email: "a@example.com" }];
  const { run } = f.orca;
  // The turn starts with a look at the accounts.
  let meanwhile = () => {};
  f.orca.run = async (args) => {
    if (args[0] === "account") meanwhile();
    return run(args);
  };
  const w = await world(t, f);
  const start = w.start({ orchestrator: "orca", account: "one" });
  assert.equal((await w.send(start)).status, 200);
  const agent = f.orca.rows[0].agents.at(-1) as Record<string, unknown>;
  agent.state = "done";
  const ask = askOf(w, start.id);
  for (const [change, says] of [
    [{ state: "working" }, /This teammate works now/],
    [{ updatedAt: 1_700_000_009_000 }, /did something while your message/],
  ] as const) {
    meanwhile = () => Object.assign(agent, change);
    const [status, error] = await refusal(w, ask);
    assert.equal(status, 409);
    assert.match(error, says);
    meanwhile = () => {};
    agent.state = "done";
  }
  assert.equal(f.state.writes.length, 1);
  // Nothing was sent, so the same request still works.
  assert.equal((await w.send(ask)).status, 200);
  assert.equal(f.state.writes.length, 2);
});

test("Only an Assistant gets ideas", async (t) => {
  const { w, f, chat } = await open(t);
  await w.saveBot({ kind: "chief" });
  assert.equal((await w.send(askOf(w, chat))).status, 409);
  assert.deepEqual(f.state.writes, []);
});

test("The message has the permission of the bot, as the form showed it", async (t) => {
  const { w, f } = await open(t);
  const issues = w.other();
  const start = w.start({}, issues);
  assert.equal((await w.send(start)).status, 200);
  Object.assign((f.paseo.agents as Row[]).at(-1)!, { status: "idle" });
  const ask = (allowed: boolean) =>
    w.send(askOf(w, start.id, { of: issues, allowed }));
  assert.equal((await ask(true)).status, 409);
  await w.saveBot({ createsIssues: true });
  assert.equal((await ask(false)).status, 409);
  assert.equal((await ask(true)).status, 200);
  assert.match(
    f.state.writes.at(-1)!.at(-1)!,
    /You may create or edit an issue/,
  );
});

// What a conversation is told, with the longest words, in a project with these tasks.
function rulesOf(tracker: string, job?: typeof leadJob) {
  const project = {
    ...{ name: "App", repository: "example/app" },
    tasks: { tracker, kind: "project", id: "1" },
  } as unknown as DuckyProject;
  const longest = "x".repeat(instructionLimit.project);
  const bot = { id: crypto.randomUUID(), instructions: longest };
  const allowed = canCreateIssues(project, { createsIssues: true });
  const words = { bot, instructions: longest };
  return chatMessage(project, words, allowed, job);
}

test("The method fits each project, and only the conversations with an Assistant", () => {
  const [github, asana, none] = ["github", "asana", "written"].map((tracker) =>
    rulesOf(tracker),
  );
  for (const [prompt, listed, says] of [
    [github, true, "You may create or edit an issue"],
    [asana, true, "Never create or edit an issue"],
    [none, false, "copies both into **New work**"],
  ] as const) {
    assert(prompt.includes(ideaMethod(listed)), says);
    assert(prompt.includes(says), says);
    assert(prompt.length <= promptLimit.chat);
  }
  assert(!ideaMethod(false).includes("already covers"));
  assert(!rulesOf("github", leadJob).includes("brings an idea"));
  assert.equal(askIdea("z".repeat(ideaLimit)).length, instructionLimit.project);
});
