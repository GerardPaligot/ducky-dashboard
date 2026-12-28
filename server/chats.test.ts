import "../testing/setup.ts";
import { fixture, serve, type Fixture } from "./worktrees.fixture.ts";
import { enable, link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { queue } from "../browser/lib/work.ts";
import { chatPrompt } from "../shared/chat.ts";
import { eligibleAgents, globalPrompt } from "../shared/launch.ts";
import { firstLimits } from "../shared/limits.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type ChatStart } from "../shared/schema/chats.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { createSlots } from "./slots.ts";
import { openStores } from "./storage/index.ts";
import { withServices } from "../shared/services.ts";

const tools = ["paseo", "orca"] as const;
const minute = 60_000;

// A project whose workspace is not its main folder, with a bot that talks about it.
async function world(t: TestContext, f: Fixture = fixture()) {
  const s = await serve(t, f);
  const bot: Bot = {
    ...{ id: crypto.randomUUID(), sourceId: f.root, name: "Teammate" },
    ...{ picture: "duck", kind: "assistant", comments: false },
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
    instructions: "Be brief.",
  };
  const saveBot = async (change: Partial<Bot> = {}) => {
    Object.assign(bot, change);
    const { status } = await s.post("bots", { type: "save", bots: [bot] });
    assert.equal(status, 200);
  };
  await saveBot();
  // Another bot, as a start names it.
  const hire = async (more: Partial<Bot> = {}) => {
    const other = { ...bot, id: crypto.randomUUID(), name: "Second", ...more };
    const { status } = await s.post("bots", { type: "save", bots: [other] });
    assert.equal(status, 200);
    return { id: other.id, instructions: other.instructions };
  };
  const read = (): Promise<Snapshot> => s.get("snapshot");
  const project = (await read()).projects![0];
  // What the form sends for what it shows.
  const start = (
    more: Partial<ChatStart> = {},
    of: DuckyProject = project,
    createsIssues = false,
  ): ChatStart => {
    const request = {
      ...{ type: "start" as const, id: crypto.randomUUID(), projectId: of.id },
      ...{ orchestrator: "paseo" as const, provider: "codex" as const },
      bot: { id: bot.id, instructions: bot.instructions },
      instructions: "What is next?",
      ...more,
    };
    return { prompt: chatPrompt(of, request, createsIssues), ...request };
  };
  return {
    ...{ ...s, f, bot, saveBot, hire, read, start },
    linked: project,
    send: (body: unknown) => s.post("chats", body),
    link: (agentId: string, more: object = {}) => ({
      ...{ type: "link", id: crypto.randomUUID(), projectId: project.id },
      ...{ agentId, ...more },
    }),
    unlink: (id: string) => ({ type: "unlink", id, projectId: project.id }),
    chat: async (projectId = project.id) =>
      (await read()).chats!.find((c) => c.projectId === projectId),
    async state() {
      return (await this.chat())?.state.kind;
    },
    // The agent of each teammate in this project.
    pairs: async () =>
      (await read())
        .chats!.filter((c) => c.projectId === project.id)
        .map((c) => [c.botId, c.agentId]),
    agent: async (id: string) => (await read()).agents.find((a) => a.id === id),
    // Another project in the same folder.
    other(tasks: DuckyProject["tasks"] = { tracker: "github" }): DuckyProject {
      const [found] = link(f.state.dbPath, [
        {
          ...{ name: "Issues", repository: "example/app", sourceId: f.root },
          ...{ workspaceId: f.root, workspaceName: "Base", tasks },
        },
      ]);
      return found;
    },
  };
}

type World = Awaited<ReturnType<typeof world>>;

const inMain = (f: Fixture, id: string, more: object = {}) =>
  f.paseoAgent(id, { workspaceId: "base", cwd: f.root, ...more });

// An agent that the owner started in the main folder.
function talks(f: Fixture, id: string, more: object = {}) {
  const agent = inMain(f, id, more);
  f.paseo.agents.push(agent);
  return agent;
}

// The tool lists the agent of a start that it did not confirm.
const appears = (
  f: Fixture,
  tool: OrchestratorId,
  id: string,
  start: string,
) =>
  tool === "paseo"
    ? f.paseo.agents.push(inMain(f, id, { labels: { ducky: start } }))
    : f.orca.rows[0].agents.push(f.orcaAgent(id));

const inAttention = async (w: World) =>
  queue(await w.read())
    .flatMap(({ entry }) => (entry.kind === "Agent" ? [entry.value.id] : []))
    .sort();

// Runs when Orca reads its accounts again, because the turn of a start came. It read
// them before to check the choice.
function onTurn(f: Fixture, act: () => unknown) {
  const { run } = f.orca;
  let reads = 0;
  f.orca.run = async (args) => {
    if (args[0] === "account" && ++reads === 2) await act();
    return run(args);
  };
}

for (const orchestrator of tools)
  test(`A ${orchestrator} conversation starts in the main folder, whatever is there`, async (t) => {
    const f = fixture();
    writeFileSync(join(f.root, "draft.txt"), "not finished");
    talks(f, "busy", { status: "running" });
    f.orca.rows[0].agents.push(f.orcaAgent("busy-too", true));
    const w = await world(t, f);
    const value = w.start({ orchestrator });
    const { status, body } = await w.send(value);
    assert.deepEqual([status, body.assignment.status], [200, "started"]);
    // The only command that changes something. It makes no worktree and no branch.
    assert.deepEqual(f.state.writes, [
      orchestrator === "paseo"
        ? [
            ...["run", "--json", "--no-wait", "--provider", "codex"],
            ...["--workspace", "base", "--label", "ducky=" + value.id],
            ...["--title", "Teammate", "--", value.prompt],
          ]
        : [
            ...["agent", "launch", "--agent", "codex"],
            ...["--worktree", "path:" + f.root, "--surface", "chat"],
            ...["--prompt", value.prompt],
          ],
    ]);
    assert.deepEqual(await w.chat(), {
      ...{ id: value.id, projectId: w.projectId, orchestrator },
      ...{ botId: w.bot.id, agentId: "new-1" },
      state: { kind: "open" },
    });
    // Orca has no option for the name, so it gets it just after.
    assert.deepEqual(
      f.state.renames,
      orchestrator === "paseo"
        ? []
        : [["chat", "rename", "--session=new-1", "--name=Teammate"]],
    );
    const agent = await w.agent("new-1");
    assert.deepEqual(
      [agent?.title, agent?.chat, agent?.progress],
      ["Teammate", w.projectId, { kind: "chat" }],
    );
    // The page of the project has it too, although its workspace is another one.
    const { agents } = await w.project();
    assert.equal(agents.find((a) => a.id === "new-1")?.chat, w.projectId);
  });

test("Paseo opens the main folder first when it does not have it", async (t) => {
  const f = fixture();
  const { paseo, root, state } = f;
  const [main] = paseo.workspaces.splice(0, 1);
  const { run } = paseo;
  const opened: string[][] = [];
  paseo.run = async (args) => {
    if (args[0] !== "workspace" || args[1] !== "create") return run(args);
    opened.push(args);
    paseo.workspaces.push(main);
    return { isolation: "local", name: "App" } as never;
  };
  const w = await world(t, f);
  const { status } = await w.send(w.start());
  assert.equal(status, 200);
  assert.deepEqual(
    opened.map((args) => [
      args[args.indexOf("--isolation") + 1],
      args[args.indexOf("--path") + 1],
    ]),
    [["local", root]],
  );
  assert.equal(state.writes.length, 1);
  assert.equal(await w.state(), "open");
});

test("Two clicks start one conversation", async (t) => {
  const w = await world(t);
  const value = w.start();
  const same = await Promise.all([w.send(value), w.send(value)]);
  assert.deepEqual(
    same.map(({ status, body }) => [status, body.assignment?.agentId]),
    [
      [200, "new-1"],
      [200, "new-1"],
    ],
  );
  // Two devices that both show the first one replace it once.
  const replaces = value.id;
  const both = await Promise.all([
    w.send(w.start({ replaces })),
    w.send(w.start({ replaces })),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
  assert.equal(w.f.state.writes.length, 2);
  // An ID is only for one request, also once its conversation was replaced.
  const { chats } = await w.read();
  const now = chats![0].id;
  const reused = { ...value, id: now, replaces: undefined };
  assert.equal((await w.send(reused)).status, 409);
  assert.equal((await w.send({ ...value, replaces: now })).status, 409);
  assert.equal(w.f.state.writes.length, 2);
});

test("Two teammates have two conversations, and a change of one leaves the other", async (t) => {
  const f = fixture();
  talks(f, "mine");
  const w = await world(t, f);
  const bot = await w.hire({ instructions: "Be bold." });
  await w.send(w.start());
  const first = await w.chat();
  const rest = async () =>
    (await w.read()).chats!.filter((c) => c.id !== first!.id);
  const second = w.start({ bot });
  assert.equal((await w.send(second)).status, 200);
  const [, write] = f.state.writes;
  assert.equal(write[write.indexOf("--title") + 1], "Second");
  assert.match(write.at(-1)!, /Be bold\./);
  for (const id of ["new-1", "new-2"])
    assert.equal((await w.agent(id))?.chat, w.projectId);
  assert.deepEqual(await w.chat(), first);
  assert.deepEqual(await rest(), [
    {
      ...{ id: second.id, projectId: w.projectId, orchestrator: "paseo" },
      ...{ botId: bot.id, agentId: "new-2", state: { kind: "open" } },
    },
  ]);
  const linked = w.link("mine", { botId: bot.id, replaces: second.id });
  assert.equal((await w.send(linked)).status, 200);
  assert.deepEqual(await w.pairs(), [
    [w.bot.id, "new-1"],
    [bot.id, "mine"],
  ]);
  assert.equal((await w.agent("new-2"))?.chat, undefined);
  // The one of the other teammate is not what this one replaces.
  const wrong = w.start({ bot, replaces: first!.id });
  assert.equal((await w.send(wrong)).status, 409);
  await w.send(w.unlink(linked.id));
  assert.equal((await w.send(wrong)).status, 409);
  assert.deepEqual(await rest(), []);
  assert.deepEqual(await w.chat(), first);
  assert.equal(f.state.writes.length, 2);
});

for (const failing of [0, 1])
  test(`A failed start of teammate ${failing + 1} leaves both conversations`, async (t) => {
    const f = fixture();
    talks(f, "one");
    talks(f, "two");
    onTurn(f, () => {
      throw Error("secret");
    });
    const w = await world(t, f);
    const { id, instructions } = w.bot;
    const both = [{ id, instructions }, await w.hire()];
    const links = ["one", "two"].map((agent, i) =>
      w.link(agent, { botId: both[i].id }),
    );
    for (const value of links) assert.equal((await w.send(value)).status, 200);
    const { chats } = await w.read();
    assert.equal(chats!.length, 2);
    const next = w.start({
      ...{ bot: both[failing], orchestrator: "orca" },
      replaces: links[failing].id,
    });
    assert.equal((await w.send(next)).status, 409);
    assert.deepEqual((await w.read()).chats, chats);
    assert.deepEqual(f.state.writes, []);
  });

test("Two devices start one conversation for each of two teammates", async (t) => {
  const w = await world(t);
  const bot = await w.hire();
  const answers = await Promise.all(
    [w.start(), w.start({ bot }), w.start(), w.start({ bot })].map(w.send),
  );
  assert.deepEqual(
    answers.map(({ status }) => status),
    [200, 200, 409, 409],
  );
  assert.equal(w.f.state.writes.length, 2);
  assert.deepEqual(await w.pairs(), [
    [w.bot.id, "new-1"],
    [bot.id, "new-2"],
  ]);
});

test("The conversation without a teammate can be given one", async (t) => {
  const f = fixture();
  talks(f, "mine");
  const w = await world(t, f);
  const linked = w.link("mine");
  await w.send(linked);
  assert.deepEqual(await w.pairs(), [[undefined, "mine"]]);
  const given = w.link("mine", { botId: w.bot.id, replaces: linked.id });
  assert.equal((await w.send(given)).status, 200);
  // The answer was lost, so the page sends it again.
  assert.equal((await w.send(given)).status, 200);
  assert.deepEqual(await w.pairs(), [[w.bot.id, "mine"]]);
  // This ID is for this teammate only.
  const without = { ...given, botId: undefined };
  assert.equal((await w.send(without)).status, 409);
  assert.deepEqual(f.state.writes, []);
});

test("A start takes the place of the conversation without a teammate only when asked", async (t) => {
  const f = fixture();
  talks(f, "mine");
  const w = await world(t, f);
  const bot = await w.hire();
  const linked = w.link("mine");
  await w.send(linked);
  assert.equal((await w.send(w.start())).status, 200);
  const both = [
    [undefined, "mine"],
    [w.bot.id, "new-1"],
  ];
  assert.deepEqual(await w.pairs(), both);
  // This teammate has one already, so the page that sent this is late.
  const { id: replaces } = linked;
  assert.equal((await w.send(w.start({ replaces }))).status, 409);
  assert.deepEqual(await w.pairs(), both);
  assert.equal((await w.send(w.start({ bot, replaces }))).status, 200);
  assert.deepEqual(
    new Map((await w.pairs()) as [string, string][]),
    new Map([
      [w.bot.id, "new-1"],
      [bot.id, "new-2"],
    ]),
  );
  assert.equal((await w.agent("mine"))?.chat, undefined);
});

test("A link needs a teammate that talks about this project, and a free conversation", async (t) => {
  const f = fixture();
  talks(f, "mine");
  talks(f, "theirs");
  const w = await world(t, f);
  enable(f.state.dbPath, "/ducky-test/other");
  const second = await w.hire();
  const deleted = await w.hire({ name: "Deleted" });
  await w.post("bots", { type: "delete", id: deleted.id });
  const elsewhere = await w.hire({ sourceId: "/ducky-test/other" });
  const reviewer = await w.hire({ name: "Reviewer", kind: "reviewer" });
  const taken = w.link("theirs", { botId: second.id });
  assert.equal((await w.send(taken)).status, 200);
  const refusal = async (agentId: string, botId?: string) => {
    const { status, body } = await w.send(w.link(agentId, { botId }));
    return [status, body.error];
  };
  for (const { id } of [deleted, elsewhere, reviewer])
    assert.deepEqual(await refusal("mine", id), [
      409,
      "This teammate cannot talk about this project any more. Choose another one.",
    ]);
  for (const id of [w.bot.id, undefined])
    assert.deepEqual(await refusal("theirs", id), [
      409,
      "This is already another conversation of this project. Unlink it first, or choose another one.",
    ]);
  assert.deepEqual(await w.pairs(), [[second.id, "theirs"]]);
  assert.equal((await refusal("mine", w.bot.id))[0], 200);
});

test("A deleted teammate keeps its conversation, quiet, until the owner unlinks it", async (t) => {
  const f = fixture();
  talks(f, "mine", { status: "waiting" });
  const w = await world(t, f);
  await w.send(w.start());
  const { id } = (await w.chat())!;
  const bot = await w.hire();
  const linked = w.link("mine", { botId: bot.id });
  await w.send(linked);
  Object.assign(f.paseo.agents.at(-1)!, { status: "waiting" });
  const { chats } = await w.read();
  for (const bot of await w.pairs())
    await w.post("bots", { type: "delete", id: bot[0] });
  assert.deepEqual((await w.read()).chats, chats);
  assert.deepEqual(await inAttention(w), []);
  // Nobody can start another one for it.
  assert.equal((await w.send(w.start({ replaces: id }))).status, 409);
  await w.send(w.unlink(id));
  assert.deepEqual(await w.pairs(), [[bot.id, "mine"]]);
  await w.send(w.unlink(linked.id));
  assert.deepEqual(await w.pairs(), []);
  assert.deepEqual(await inAttention(w), ["mine", "new-1"]);
});

for (const orchestrator of tools)
  test(`A ${orchestrator} conversation is not the one that another teammate waits for`, async (t) => {
    const w = await world(t);
    const bot = await w.hire();
    Object.assign(w.f.state, { lists: false, fails: true });
    const lost = w.start({ orchestrator });
    await w.send(lost);
    appears(w.f, orchestrator, "mine", lost.id);
    // Before any page could show that it is there.
    const linked = w.link("mine", { botId: bot.id });
    assert.equal((await w.send(linked)).status, 200);
    assert.deepEqual(await w.pairs(), [
      [w.bot.id, undefined],
      [bot.id, "mine"],
    ]);
    assert.equal(await w.state(), "unconfirmed");
    appears(w.f, orchestrator, "late", lost.id);
    assert.deepEqual(await w.pairs(), [
      [w.bot.id, "late"],
      [bot.id, "mine"],
    ]);
  });

test("A lost Orca start is found later beside a conversation that Orca confirmed", async (t) => {
  const w = await world(t);
  const bot = await w.hire();
  const orchestrator = "orca";
  await w.send(w.start({ orchestrator }));
  Object.assign(w.f.state, { lists: false, fails: true });
  await w.send(w.start({ orchestrator, bot }));
  appears(w.f, orchestrator, "late", "");
  assert.deepEqual(await w.pairs(), [
    [w.bot.id, "new-1"],
    [bot.id, "late"],
  ]);
});

for (const where of ["one project", "two projects"])
  test(`Two lost Orca starts in ${where} do not share the agent that appears`, async (t) => {
    const w = await world(t);
    const bot = await w.hire();
    const place = where === "one project" ? w.linked : w.other();
    Object.assign(w.f.state, { lists: false, fails: true });
    const orchestrator = "orca";
    for (const value of [
      w.start({ orchestrator }),
      w.start({ orchestrator, bot }, place),
    ])
      assert.equal((await w.send(value)).body.assignment.status, "uncertain");
    appears(w.f, orchestrator, "late", "");
    // The page of a project knows only its own launches.
    for (const id of [w.projectId, place.id]) await w.project(id);
    const { agents, chats } = await w.read();
    assert.deepEqual(
      chats!.map((c) => c.state.kind),
      ["unconfirmed", "unconfirmed"],
    );
    const late = agents.find((a) => a.id === "late");
    assert.deepEqual([late?.chat, late?.launchId], [undefined, undefined]);
  });

for (const orchestrator of tools)
  test(`A ${orchestrator} start without an answer is not repeated, and is found later`, async (t) => {
    const w = await world(t);
    const { state } = w.f;
    state.lists = false;
    state.fails = true;
    const value = w.start({ orchestrator });
    const first = await w.send(value);
    assert.deepEqual(
      [first.status, first.body.assignment.status],
      [200, "uncertain"],
    );
    assert.equal(await w.state(), "unconfirmed");
    // The same click again, and another one that does not know about it.
    assert.equal((await w.send(value)).body.assignment.status, "uncertain");
    assert.equal((await w.send(w.start({ orchestrator }))).status, 409);
    // Nobody knows yet which agent would get the name.
    assert.equal((await w.send(named(w, value.id))).status, 409);
    assert.equal(state.writes.length, 1);
    appears(w.f, orchestrator, "late", value.id);
    assert.equal(await w.state(), "open");
    assert.equal((await w.agent("late"))?.chat, w.projectId);
    assert.equal((await w.send(value)).body.assignment.agentId, "late");
    assert.equal(state.writes.length, 1);
  });

test("The owner can start another one when a start was not confirmed", async (t) => {
  const w = await world(t);
  w.f.state.lists = false;
  w.f.state.fails = true;
  const lost = w.start();
  await w.send(lost);
  Object.assign(w.f.state, { lists: true, fails: false });
  const { status } = await w.send(w.start({ replaces: lost.id }));
  assert.equal(status, 200);
  assert.equal((await w.agent("new-2"))?.chat, w.projectId);
  // The first one did start. It is an agent like the others.
  appears(w.f, "paseo", "late", lost.id);
  const late = await w.agent("late");
  assert.ok(late && !late.chat);
});

test("A start that waits for its turn is not called unconfirmed", async (t) => {
  const w = await world(t);
  let open = () => {};
  w.f.state.gate = new Promise((resolve) => (open = resolve));
  const starting = w.send(w.start());
  while (!w.f.state.writes.length)
    await new Promise((resolve) => setTimeout(resolve, 5));
  const meanwhile = await w.state();
  open();
  assert.equal((await starting).status, 200);
  assert.equal(meanwhile, "starting");
  assert.equal(await w.state(), "open");
});

test("A start that reached no agent keeps the earlier conversation, and can be tried again", async (t) => {
  const f = fixture();
  talks(f, "first");
  onTurn(f, () => {
    throw Error("secret");
  });
  const w = await world(t, f);
  const first = w.link("first");
  assert.equal((await w.send(first)).status, 200);
  const next = w.start({ orchestrator: "orca", replaces: first.id });
  const refused = await w.send(next);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /started nothing/);
  assert.equal((await w.chat())?.id, first.id);
  assert.equal((await w.agent("first"))?.chat, w.projectId);
  assert.equal((await w.send(next)).status, 200);
  assert.equal((await w.chat())?.id, next.id);
  assert.equal(f.state.writes.length, 1);
});

test("A project that is removed while a start waits gets no conversation", async (t) => {
  const f = fixture();
  let remove = async () => {};
  onTurn(f, () => remove());
  const w = await world(t, f);
  remove = async () => {
    await w.post("projects/remove", { sourceId: f.root });
  };
  const { status } = await w.send(w.start({ orchestrator: "orca" }));
  assert.equal(status, 409);
  assert.deepEqual(w.f.state.writes, []);
});

test("A linked conversation gets no message", async (t) => {
  const f = fixture();
  talks(f, "mine", { status: "running" });
  f.orca.rows[0].agents.push(f.orcaAgent("orca-one"));
  const w = await world(t, f);
  const value = w.link("mine");
  assert.equal((await w.send(value)).status, 200);
  // The answer was lost, so the page sends it again.
  assert.equal((await w.send(value)).status, 200);
  assert.equal((await w.send({ ...value, agentId: "orca-one" })).status, 409);
  assert.equal((await w.agent("mine"))?.chat, w.projectId);
  const next = w.link("orca-one", { replaces: value.id });
  assert.equal((await w.send(next)).status, 200);
  assert.deepEqual(await w.chat(), {
    ...{ id: next.id, projectId: w.projectId, orchestrator: "orca" },
    agentId: "orca-one",
    state: { kind: "open" },
  });
  assert.deepEqual(f.state.writes, []);
});

test("Only a listed conversation in the main folder of this project can be linked", async (t) => {
  const f = fixture();
  f.paseo.agents.push(f.paseoAgent("in-worktree"));
  talks(f, "theirs");
  const w = await world(t, f);
  const other = w.other();
  const taken = w.link("theirs", { projectId: other.id });
  assert.equal((await w.send(taken)).status, 200);
  const refusal = async (id: string) => {
    const { status, body } = await w.send(w.link(id));
    return [status, body.error];
  };
  assert.deepEqual(await refusal("in-worktree"), [
    409,
    "This conversation is not in the main folder of this project. Choose another one.",
  ]);
  assert.deepEqual(await refusal("theirs"), [
    409,
    "This is the conversation of another project. Unlink it there first.",
  ]);
  assert.equal((await refusal("unknown"))[0], 404);
  f.state.paseoDown = true;
  assert.equal((await refusal("theirs"))[0], 502);
  assert.equal(await w.chat(), undefined);
});

test("Two projects with one folder have their own conversations", async (t) => {
  const w = await world(t);
  const other = w.other();
  const orchestrator = "orca";
  // This one never started, and the next one must not pass for it.
  Object.assign(w.f.state, { lists: false, fails: true });
  await w.send(w.start({ orchestrator }));
  Object.assign(w.f.state, { lists: true, fails: false });
  const theirs = w.start({ orchestrator }, other);
  assert.equal((await w.send(theirs)).status, 200);
  const chats = async () =>
    Object.fromEntries(
      (await w.read()).chats!.map((c) => [c.projectId, c.state.kind]),
    );
  assert.deepEqual(await chats(), {
    [w.projectId]: "unconfirmed",
    [other.id]: "open",
  });
  assert.equal((await w.agent("new-2"))?.chat, other.id);
  // Only its own project can unlink it.
  await w.send(w.unlink(theirs.id));
  assert.equal((await w.chat(other.id))?.id, theirs.id);
  // Also once it is an agent like the others.
  await w.send({ type: "unlink", id: theirs.id, projectId: other.id });
  assert.deepEqual(await chats(), { [w.projectId]: "unconfirmed" });
  talks(w.f, "mine");
  const { id: replaces } = (await w.chat())!;
  const linked = w.link("mine", { botId: w.bot.id, replaces });
  assert.equal((await w.send(linked)).status, 200);
  const shown = async (id: string) =>
    (await w.project(id)).agents.map((a) => a.id);
  assert.deepEqual(await shown(w.projectId), ["mine"]);
  // Its workspace is the main folder, so it has every other agent there.
  assert.deepEqual(await shown(other.id), ["new-2"]);
});

test("Replacing and unlinking stop nothing, and leave an agent like the others", async (t) => {
  const f = fixture();
  talks(f, "first", { status: "done", labels: { asana: "42" } });
  const w = await world(t, f);
  const first = w.link("first");
  await w.send(first);
  assert.equal((await w.agent("first"))?.taskId, undefined);
  const second = w.start({ replaces: first.id });
  await w.send(second);
  const before = await w.agent("first");
  assert.deepEqual([before?.chat, before?.taskId], [undefined, "42"]);
  // A page that is late must not take the new one away.
  assert.equal((await w.send(w.unlink(first.id))).status, 200);
  assert.equal((await w.chat())?.id, second.id);
  // It needs no tool.
  Object.assign(f.state, { paseoDown: true, orcaDown: true });
  for (let i = 0; i < 2; i++)
    assert.equal((await w.send(w.unlink(second.id))).status, 200);
  Object.assign(f.state, { paseoDown: false, orcaDown: false });
  assert.equal(await w.chat(), undefined);
  const after = await w.agent("new-1");
  assert.deepEqual(
    [after?.chat, after?.progress?.kind],
    [undefined, "working"],
  );
  assert.deepEqual(
    f.state.writes.map(([command]) => command),
    ["run"],
  );
  // Its bot is still known.
  assert.equal(
    (await w.read()).assignments!.find((a) => a.agentId === "new-1")?.botId,
    w.bot.id,
  );
});

test("The button says when a conversation is gone, and when nobody can tell", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const w = await world(t);
  const { paseo, state } = w.f;
  state.lists = false;
  const value = w.start();
  await w.send(value);
  assert.equal(await w.state(), "starting");
  t.mock.timers.tick(6 * minute);
  assert.equal(await w.state(), "gone");
  // Ducky keeps the link, so it is back when the tool lists it again.
  const agent = inMain(w.f, "new-1", { labels: { ducky: value.id } });
  paseo.agents.push(agent);
  assert.equal(await w.state(), "open");
  // One failure proves nothing.
  state.paseoDown = true;
  assert.equal(await w.state(), "open");
  assert.deepEqual((await w.chat())?.state, {
    kind: "unchecked",
    reason: "Paseo did not answer.",
  });
  state.paseoDown = false;
  paseo.agents = [];
  assert.equal(await w.state(), "gone");
  // The tool answers, but does not show the project any more.
  paseo.projects = paseo.projects.slice(1);
  paseo.workspaces = paseo.workspaces.slice(2);
  assert.deepEqual((await w.chat())?.state, {
    kind: "unchecked",
    reason: "Paseo does not list this project.",
  });
});

test("A new conversation that its tool listed is gone as soon as it is deleted", async (t) => {
  const w = await world(t);
  await w.send(w.start());
  assert.equal(await w.state(), "open");
  w.f.paseo.agents = [];
  assert.equal(await w.state(), "gone");
});

test("A project without a page hides no conversation, and keeps none from another project", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture();
  talks(f, "chat", { status: "waiting" });
  const w = await world(t, f);
  const other = w.other();
  await w.send(w.link("chat"));
  assert.deepEqual(await inAttention(w), []);
  const theirs = w.link("chat", { projectId: other.id });
  // Its workspace is gone. For some minutes the answer can be wrong.
  const { workspaces } = f.paseo;
  const { rows } = f.orca;
  f.paseo.workspaces = workspaces.filter((x) => x.cwd !== f.tree);
  f.orca.rows = rows.filter((x) => x.path !== f.tree);
  assert.equal((await w.agent("chat"))?.chat, w.projectId);
  assert.equal((await w.send(theirs)).status, 409);
  t.mock.timers.tick(6 * minute);
  assert.equal(await w.chat(), undefined);
  assert.deepEqual(await inAttention(w), ["chat"]);
  // The link is kept for when the project is back.
  Object.assign(f.paseo, { workspaces });
  Object.assign(f.orca, { rows });
  assert.equal((await w.agent("chat"))?.chat, w.projectId);
  f.paseo.workspaces = workspaces.filter((x) => x.cwd !== f.tree);
  f.orca.rows = rows.filter((x) => x.path !== f.tree);
  await w.read();
  t.mock.timers.tick(6 * minute);
  assert.equal((await w.send(theirs)).status, 200);
  assert.equal((await w.agent("chat"))?.chat, other.id);
  // It has one project, also after the first one is back.
  Object.assign(f.paseo, { workspaces });
  Object.assign(f.orca, { rows });
  assert.equal((await w.agent("chat"))?.chat, other.id);
  assert.equal(await w.chat(), undefined);
  assert.deepEqual(f.state.writes, []);
});

test("A conversation asks for nobody, and unlinking it is not news", async (t) => {
  const f = fixture();
  const chat = talks(f, "chat", { status: "running" });
  const usual = talks(f, "usual", { status: "running" });
  const w = await world(t, f);
  const value = w.link("chat");
  await w.send(value);
  await w.observe();
  const news = async () => {
    await w.observe();
    return (await w.read()).activity!.map((a) => a.item);
  };
  const change = (status: string) => {
    const updatedAt = new Date().toISOString();
    for (const agent of [chat, usual])
      Object.assign(agent, { status, updatedAt });
  };
  change("waiting");
  assert.deepEqual(await news(), ["Agent:usual"]);
  assert.deepEqual(await inAttention(w), ["usual"]);
  // The page shows it beside the button.
  assert.equal((await w.agent("chat"))?.status, "waiting");
  change("failed");
  assert.deepEqual(await news(), ["Agent:usual", "Agent:usual"]);
  assert.deepEqual(await inAttention(w), ["usual"]);
  await w.send(w.unlink(value.id));
  assert.deepEqual(await news(), ["Agent:usual", "Agent:usual"]);
  assert.deepEqual(await inAttention(w), ["chat", "usual"]);
});

test("Two conversations of a project are both quiet, and never reused", async (t) => {
  const f = fixture();
  const all = ["one", "two", "usual"].map((id) =>
    talks(f, id, { status: "running" }),
  );
  const w = await world(t, f);
  const { id: projectId } = w.other();
  const second = await w.hire();
  for (const [id, botId] of [
    ["one", w.bot.id],
    ["two", second.id],
  ]) {
    const { status } = await w.send(w.link(id, { projectId, botId }));
    assert.equal(status, 200);
  }
  await w.observe();
  const change = (status: string) => {
    const updatedAt = new Date().toISOString();
    for (const agent of all) Object.assign(agent, { status, updatedAt });
  };
  change("waiting");
  await w.observe();
  const { activity } = await w.read();
  assert.deepEqual(
    activity!.map((a) => a.item),
    ["Agent:usual"],
  );
  assert.deepEqual(await inAttention(w), ["usual"]);
  change("idle");
  const free = eligibleAgents(await w.project(projectId), projectId);
  assert.deepEqual(
    free.map((a) => a.id),
    ["usual"],
  );
});

test("The work in the main folder is not the work of the conversation", async (t) => {
  const f = fixture();
  writeFileSync(join(f.root, "draft.txt"), "not finished");
  talks(f, "chat", { updatedAt: "2026-01-02" });
  const w = await world(t, f);
  const value = w.link("chat");
  const facts = async (id: string) => {
    const agent = await w.agent(id);
    return [agent?.progress?.kind, agent?.unpushed?.files];
  };
  assert.deepEqual(await facts("chat"), ["not-pushed", 1]);
  await w.send(value);
  assert.deepEqual(await facts("chat"), ["chat", undefined]);
  // It is still the work of an agent that worked there before.
  talks(f, "writer", { updatedAt: "2026-01-01" });
  assert.deepEqual(await facts("writer"), ["not-pushed", 1]);
  assert.deepEqual(await facts("chat"), ["chat", undefined]);
});

test("A conversation is about no task and no pull request, whatever names one", async (t) => {
  const f = fixture();
  const launch = crypto.randomUUID();
  const branch = "ducky/" + launch;
  // The owner left the main folder on the branch of a pull request.
  memory.checkout(f.root, { create: branch });
  f.pr.branch = branch;
  Object.assign(f.orca.rows[0], { branch: "refs/heads/" + branch });
  f.orca.rows[0].agents.push(f.orcaAgent("branch"));
  talks(f, "title", { name: "PR #7 of a task", labels: { asana: "42" } });
  const w = await world(t, f);
  const links = async (id: string, of?: string) => {
    const { agents } = of ? await w.project(of) : await w.read();
    const agent = agents.find((a) => a.id === id)!;
    return {
      ...{ task: agent.taskId, tasks: agent.taskLinks?.length },
      ...{ number: agent.prNumber, pulls: agent.branchPRs?.length },
      ...{ launch: agent.launchId, reusable: agent.reusable },
      repository: agent.branchRepository,
    };
  };
  const usual = {
    ...{ tasks: 1, number: 7, pulls: 1 },
    repository: "example/app",
  };
  const onBranch = await links("branch");
  assert.deepEqual(onBranch, {
    ...{ ...usual, task: undefined, launch, reusable: true },
  });
  assert.deepEqual(await links("title"), {
    ...{ ...usual, task: "42", launch: undefined, reusable: true },
  });
  let replaces: string | undefined;
  for (const id of ["branch", "title"]) {
    const value = w.link(id, { replaces });
    assert.equal((await w.send(value)).status, 200);
    replaces = value.id;
    for (const of of [undefined, w.projectId])
      assert.deepEqual(await links(id, of), {
        ...{ task: undefined, tasks: undefined, number: undefined },
        ...{ pulls: undefined, launch: undefined, reusable: false },
        repository: undefined,
      });
  }
  assert.deepEqual(await links("branch"), onBranch);
});

test("A conversation is never cleared or given other work", async (t) => {
  const f = fixture();
  const w = await world(t, f);
  const other = w.other();
  talks(f, "chat", { status: "failed", labels: { asana: "42" } });
  const value = w.link("chat", { projectId: other.id });
  await w.send(value);
  // A review of the same task, which clears the agents that ended before.
  assert.equal((await w.launch(await w.request())).status, 200);
  assert.equal((await w.agent("chat"))?.cleared, undefined);
  Object.assign(f.paseo.agents[0], { status: "idle" });
  f.paseo.agents.length = 1;
  const free = async () =>
    eligibleAgents(await w.project(other.id), other.id).map((a) => a.id);
  assert.deepEqual(await free(), []);
  const given = await w.request({
    ...{ projectId: other.id, existingAgentId: "chat", worktreeId: undefined },
    ...{ prNumber: undefined, revision: undefined, profile: "investigator" },
  });
  assert.equal((await w.launch(given)).status, 409);
  const plan = await w.post("plans", {
    type: "create",
    request: await w.request({
      ...{ worktreeId: undefined, account: "codex", profile: "investigator" },
      ...{ prNumber: undefined, revision: undefined },
    }),
    condition: { type: "agent", id: "chat" },
  });
  assert.equal(plan.status, 409);
  assert.match(plan.body.error, /conversation of a project/);
  await w.send({ type: "unlink", id: value.id, projectId: other.id });
  assert.deepEqual(await free(), ["chat"]);
});

test("Conversations take no place of the agents that Ducky starts by itself", () => {
  const stores = openStores();
  const project: DuckyProject = withServices({
    ...{ id: crypto.randomUUID(), name: "App", repository: "example/app" },
    ...{ sourceId: "/app", workspaceId: "/app", workspaceName: "Base" },
    tasks: { tracker: "github" },
  });
  stores.projects.save(project);
  const slots = createSlots(stores);
  const catalog = {
    ...{ agents: [], working: [], errors: [], older: [], absent: [] },
  };
  const fill = (planned?: true) => {
    for (let i = 0; i < Number(firstLimits.running); i++)
      stores.projects.reserve(
        {
          ...{ requestId: crypto.randomUUID(), projectId: project.id, planned },
          ...{ profile: planned ? "auto" : "project-chat", provider: "codex" },
          ...{ orchestrator: "paseo", worktreeId: "/app", status: "started" },
          createdAt: new Date().toISOString(),
        },
        "",
      );
    return slots.held(catalog as unknown as Catalog, {
      ...{ id: "", launcher: undefined, owner: "" },
      sourceId: project.sourceId,
    });
  };
  assert.equal(fill(), undefined);
  assert.equal(fill(true)!.by, "mac");
  stores.close();
});

test("The switch of the bot decides if the prompt allows an issue, never for Asana", async (t) => {
  const w = await world(t);
  const issues = w.other();
  const allowed = () => w.start({}, issues, true);
  // Nobody can send a permission that the bot does not have.
  assert.equal((await w.send(allowed())).status, 409);
  await w.saveBot({ createsIssues: true });
  assert.equal((await w.send(w.start({}, issues))).status, 409);
  assert.equal((await w.send(allowed())).status, 200);
  assert.match(w.f.state.writes[0].at(-1)!, /You may create or edit an issue/);
  // This one has its tasks in Asana, and the same bot.
  assert.equal((await w.send(w.start({}, w.linked, true))).status, 409);
  assert.equal((await w.send(w.start())).status, 200);
  assert.match(w.f.state.writes[1].at(-1)!, /Never create or edit an issue/);
});

test("A start needs a bot of this kind, as the form showed it", async (t) => {
  const w = await world(t);
  const seen = w.start();
  await w.saveBot({ instructions: "Answer in French." });
  assert.equal((await w.send(seen)).status, 409);
  const reviewer = { ...w.bot, id: crypto.randomUUID(), name: "Reviewer" };
  await w.post("bots", {
    type: "save",
    bots: [{ ...reviewer, kind: "reviewer" }],
  });
  const { instructions } = reviewer;
  const wrong = w.start({ bot: { id: reviewer.id, instructions } });
  assert.equal((await w.send(wrong)).status, 409);
  const { bot: _, ...without } = w.start();
  assert.equal((await w.send(without)).status, 400);
  assert.deepEqual(w.f.state.writes, []);
  assert.equal(await w.chat(), undefined);
});

for (const [profile, only] of [
  ["project-chat", /^Start this conversation on the page of the project\.$/],
  ["task-lead", /./],
] as const)
  test(`Nothing else starts a ${profile}`, async (t) => {
    const w = await world(t);
    const request: LaunchRequest = {
      ...{ requestId: crypto.randomUUID(), orchestrator: "paseo" },
      ...{ projectId: w.projectId, taskId: "42", provider: "codex" },
      ...{ account: "codex", profile, instructions: "" },
    };
    const { projectId: _, ...task } = request;
    const run: GlobalRequest = { ...task };
    const approved = { ...request, prompt: "Talk" };
    for (const [route, body] of [
      ["launch", approved],
      ["action", { type: "start", ...run, prompt: globalPrompt(run) }],
      [
        "plans",
        {
          ...{ type: "create", request: approved },
          condition: { type: "task", id: "43" },
        },
      ],
    ] as const) {
      const { status, body: answer } = await w.post(route, body);
      assert.equal(status, 400, route);
      assert.match(answer.error, only, route);
    }
    assert.deepEqual(w.f.state.writes, []);
  });

const named = (w: World, id: string) => ({
  ...{ type: "name", id, projectId: w.projectId },
});

const titleOf = async (w: World, id: string) => (await w.agent(id))?.title;

// Holds the next rename until it is let go.
function hold(f: Fixture) {
  const { run } = f.paseo;
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  f.paseo.run = async (args) => {
    if (args[0] === "agent") await held;
    return run(args);
  };
  return () => go();
}

for (const orchestrator of tools)
  test(`A renamed teammate renames its ${orchestrator} conversation, and no agent of a task`, async (t) => {
    const w = await world(t);
    const { state } = w.f;
    const name = '- The "big"  🦆';
    await w.send(w.start({ orchestrator }));
    // Another agent has the same name in its tool.
    if (orchestrator === "paseo") talks(w.f, "same", { name: "Teammate" });
    state.renames = [];
    await w.saveBot({ instructions: "Be bold." });
    assert.deepEqual(state.renames, []);
    await w.saveBot({ name });
    const plain = '--name=- The "big" 🦆';
    assert.deepEqual(state.renames, [
      orchestrator === "paseo"
        ? ["agent", "update", "--json", plain, "--", "new-1"]
        : ["chat", "rename", "--session=new-1", plain],
    ]);
    assert.equal(await titleOf(w, "new-1"), '- The "big" 🦆');
    // The next one knows the name without its second space.
    await w.saveBot({ name: "Advisor" });
    assert.equal(await titleOf(w, "new-1"), "Advisor");
    assert.equal(state.writes.length, 1);
  });

test("A name that the owner gave stays, in each project of the checkout", async (t) => {
  const w = await world(t);
  const other = w.other();
  await w.send(w.start());
  await w.send(w.start({}, other));
  const [, theirs] = w.f.paseo.agents as { name: string }[];
  theirs.name = "Mine";
  await w.saveBot({ name: "Advisor" });
  assert.equal(await titleOf(w, "new-1"), "Advisor");
  assert.equal(await titleOf(w, "new-2"), "Mine");
  theirs.name = "Advisor";
  await w.saveBot({ name: "Guide" });
  assert.equal(await titleOf(w, "new-1"), "Guide");
  assert.equal(await titleOf(w, "new-2"), "Guide");
});

test("A renamed teammate renames its conversations together", async (t) => {
  const w = await world(t);
  await w.send(w.start());
  await w.send(w.start({}, w.other()));
  const { run } = w.f.paseo;
  let asked = 0;
  let go = () => {};
  const both = new Promise<void>((resolve) => (go = resolve));
  w.f.paseo.run = async (args) => {
    if (args[0] === "agent") {
      // The first one waits for the second.
      if (++asked === 2) go();
      await both;
    }
    return run(args);
  };
  await w.saveBot({ name: "Advisor" });
  for (const id of ["new-1", "new-2"])
    assert.equal(await titleOf(w, id), "Advisor");
});

test("The last of two quick names stays", async (t) => {
  const w = await world(t);
  await w.send(w.start());
  const go = hold(w.f);
  const first = w.saveBot({ name: "Advisor" });
  while ((await w.read()).bots![0].name !== "Advisor");
  const second = w.saveBot({ name: "Guide" });
  while ((await w.read()).bots![0].name !== "Guide");
  go();
  await Promise.all([first, second]);
  assert.equal(await titleOf(w, "new-1"), "Guide");
  assert.equal(w.f.state.renames.length, 2);
});

for (const orchestrator of tools)
  test(`A teammate that is renamed while ${orchestrator} starts its conversation gives it the new name`, async (t) => {
    const w = await world(t);
    let open = () => {};
    w.f.state.gate = new Promise((resolve) => (open = resolve));
    const starting = w.send(w.start({ orchestrator }));
    while (!w.f.state.writes.length)
      await new Promise((resolve) => setTimeout(resolve, 5));
    await w.saveBot({ name: "Advisor" });
    open();
    assert.equal((await starting).status, 200);
    assert.equal(await titleOf(w, "new-1"), "Advisor");
    assert.equal(w.f.state.renames.length, 1);
  });

test("A teammate is saved also when its tool cannot rename its conversation", async (t) => {
  const w = await world(t);
  const { paseo, state } = w.f;
  await w.send(w.start());
  state.nameless.push("paseo");
  await w.saveBot({ name: "Advisor" });
  state.paseoDown = true;
  await w.saveBot({ name: "Guide" });
  state.paseoDown = false;
  assert.equal(await titleOf(w, "new-1"), "Teammate");
  assert.equal(state.renames.length, 1);
  // Without a conversation, nobody has to ask the tools.
  await w.send(w.unlink((await w.chat())!.id));
  const { run } = paseo;
  let asked = 0;
  paseo.run = (args) => {
    asked++;
    return run(args);
  };
  await w.saveBot({ name: "Mentor" });
  assert.equal(asked, 0);
});

for (const orchestrator of tools)
  test(`A click gives a ${orchestrator} conversation the name of its teammate`, async (t) => {
    const f = fixture();
    talks(f, "mine");
    f.orca.rows[0].agents.push(f.orcaAgent("mine"));
    if (orchestrator === "paseo") f.orca.rows[0].agents = [];
    else f.paseo.agents = [];
    const w = await world(t, f);
    const linked = w.link("mine", { botId: w.bot.id });
    await w.send(linked);
    assert.notEqual(await titleOf(w, "mine"), "Teammate");
    for (let i = 0; i < 2; i++)
      assert.equal((await w.send(named(w, linked.id))).status, 200);
    assert.equal(await titleOf(w, "mine"), "Teammate");
    // The second click had nothing to change, and the agent got no message.
    assert.equal(f.state.renames.length, 1);
    assert.deepEqual(f.state.writes, []);
  });

test("A conversation that Orca could not name starts, and gets its name later", async (t) => {
  const w = await world(t);
  const { state } = w.f;
  state.nameless.push("orca");
  const value = w.start({ orchestrator: "orca" });
  const { status, body } = await w.send(value);
  assert.deepEqual([status, body.assignment.status], [200, "started"]);
  assert.equal(await w.state(), "open");
  const agent = await w.agent("new-1");
  assert.deepEqual([agent?.title, agent?.unnamed], ["Orca new-1", undefined]);
  const refused = await w.send(named(w, value.id));
  assert.equal(refused.status, 502);
  assert.match(refused.body.error, /^Orca did not confirm .* update Orca/);
  assert.doesNotMatch(refused.body.error, /secret/);
  state.nameless = [];
  assert.equal((await w.send(named(w, value.id))).status, 200);
  assert.equal(await titleOf(w, "new-1"), "Teammate");
  assert.equal(state.writes.length, 1);
});

test("A click names nothing without a teammate, an agent or an answer", async (t) => {
  const f = fixture();
  talks(f, "mine");
  const w = await world(t, f);
  const refusal = async (body: unknown) => {
    const { status, body: answer } = await w.send(body);
    return [status, answer.error];
  };
  const changed =
    "This conversation changed. Refresh the page, then try again.";
  const nobody =
    "This conversation has no teammate any more, so its name stays. Refresh the page.";
  assert.deepEqual(await refusal(named(w, crypto.randomUUID())), [
    409,
    changed,
  ]);
  const alone = w.link("mine");
  await w.send(alone);
  assert.deepEqual(await refusal(named(w, alone.id)), [409, nobody]);
  const given = w.link("mine", { botId: w.bot.id, replaces: alone.id });
  await w.send(given);
  const { id: elsewhere } = w.other();
  assert.deepEqual(
    await refusal({ ...named(w, given.id), projectId: elsewhere }),
    [409, changed],
  );
  f.state.paseoDown = true;
  const [status, error] = await refusal(named(w, given.id));
  assert.equal(status, 502);
  assert.match(error, /could not check Paseo/);
  f.state.paseoDown = false;
  const [agent] = f.paseo.agents.splice(0, 1);
  assert.deepEqual(await refusal(named(w, given.id)), [
    ...[404, "This agent is no longer available."],
  ]);
  f.paseo.agents.push(agent);
  await w.post("bots", { type: "delete", id: w.bot.id });
  assert.deepEqual(await refusal(named(w, given.id)), [409, nobody]);
  assert.deepEqual(f.state.renames, []);
});
