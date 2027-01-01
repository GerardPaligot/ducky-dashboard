import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { type Account } from "../shared/schema/accounts.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { kindFor } from "../shared/schema/kinds.ts";
import { accountOn, agentOn } from "../shared/places.ts";
import { chatJob, chatPrompt } from "../shared/chat.ts";
import { globalPrompt } from "../shared/launch.ts";
import { waitingForTool } from "../shared/waiting.ts";
import { withWorkbench } from "./harness.fixture.ts";
import { heardBy } from "./slots-launchers.ts";
import { usualTools } from "./services.fixture.ts";
import { teamId } from "../shared/schema/team.ts";
import { all, bot, clicked, followed, saving, send } from "./team.fixture.ts";
import { ComputerSlow } from "./computers/away.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

// Which account an agent uses on another computer.

type Far = Awaited<ReturnType<typeof farWorld>>;

const day = 24 * 60;

const at = (id: string, owner?: string, more: Partial<Account> = {}) => ({
  ...{ id, name: id + "@example.com", usable: true, owner, ...more },
});

// The account of the bots of this Mac is "codex" here, and has another ID there. The usual one
// there is of somebody else.
const others = [at("usual", "you", { usual: true })];
const right = [...others, at("far-id", "codex")];

const far = async (t: TestContext, more = {}) => {
  const f = await farWorld(t, { review: undefined, ...more });
  f.state.accounts = right;
  return f;
};

const missing = (bot = "Bot 1") =>
  `The Codex account of ${bot} is not on The Linux computer. Sign in to it there, or allow another one in Settings, under Computers.`;

const ref = { orchestrator: "paseo", provider: "codex", account: "codex" };

const allow = (f: Far, other: string | null) =>
  f.w.post("stand-ins", { ...ref, computer: f.computer, other });

async function look({ w }: Far, minutes = 1) {
  w.pass(minutes);
  await w.observe();
}

const alone = (f: Far, more: Partial<ApprovedLaunch> = {}) => ({
  ...f.onIt(more),
  workflow: undefined,
});

// A plan whose condition is met.
async function planned(f: Far, request = alone(f)) {
  const before = f.state.accounts;
  f.state.accounts = right;
  await f.w.plan("before", request);
  f.state.accounts = before;
  f.w.end("before");
  return request;
}

const stateOf = async (f: Far, { requestId }: ApprovedLaunch) =>
  (await f.w.read()).plans!.list.find((p) => p.id === requestId)?.state;

const cards = async (f: Far) =>
  waitingForTool(await f.w.read()).map(({ detail, tool }) => ({
    ...{ detail, ...tool },
  }));

test("A form, a plan and the steps of a workflow use the account of the bot there", async (t) => {
  const f = await farWorld(t);
  f.w.state.inDucky = { summary: false };
  f.state.accounts = right;
  const request = await f.start(f.onIt());
  f.write(request);
  await f.w.observe();
  f.w.pass(1);
  f.write(request);
  await f.w.observe();
  await f.w.observe();
  assert.equal(
    f.state.started[1].requestId,
    request.workflow!.review![0].requestId,
  );
  const plan = await planned(f, alone(f, { taskId: f.w.addTask() }));
  await look(f);
  assert.equal(f.state.started.at(-1)!.requestId, plan.requestId);
  assert.deepEqual(f.state.used, ["far-id", "far-id", "far-id"]);
});

test("A conversation and a run without a project use it too", async (t) => {
  const f = await far(t);
  const { project } = f.w;
  const bot = {
    ...{ ...f.w.bots[0], id: uuid(80), name: "Teammate" },
    kind: kindFor(chatJob),
  };
  const saved = await f.w.post("bots", { type: "save", bots: [bot] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const talk = {
    ...{ type: "start" as const, id: uuid(90), projectId: project.id },
    ...{ orchestrator: "paseo" as const, provider: "codex" },
    ...{ account: "codex", instructions: "What is next?" },
    bot: { id: bot.id, instructions: bot.instructions },
  };
  const where = { ...project, computer: f.computer };
  const chat = await f.w.post("chats", {
    ...{ ...talk, prompt: chatPrompt(where, talk, false) },
  });
  assert.equal(chat.status, 200, JSON.stringify(chat.body));
  const run = {
    ...{ requestId: uuid(91), orchestrator: "paseo" as const },
    ...{ provider: "codex", account: "codex", profile: "custom" as const },
    ...{ taskId: "example/app#1", instructions: "Look at it." },
  };
  const ran = await f.w.post("action", {
    ...{ ...run, type: "start", prompt: globalPrompt(run, f.computer) },
  });
  assert.equal(ran.status, 200, JSON.stringify(ran.body));
  assert.deepEqual(f.state.used, ["far-id", "far-id"]);
});

test("Two starts at once each keep their own account", async (t) => {
  const f = await far(t);
  f.w.state.otherAccounts = ["work"];
  f.state.accounts = [...right, at("far-work", "work")];
  const one = alone(f);
  const two = alone(f, { account: "work", taskId: f.w.addTask() });
  await Promise.all([one, two].map((request) => f.start(request)));
  const used = new Map(
    f.state.started.map((s, i) => [s.requestId, f.state.used[i]]),
  );
  assert.deepEqual(
    [one, two].map((r) => used.get(r.requestId)),
    ["far-id", "far-work"],
  );
});

test("A click without the account there starts nothing, and says which one is missing", async (t) => {
  const f = await far(t);
  f.state.accounts = others;
  const refused = await f.w.post("launch", f.onIt());
  assert.deepEqual(refused, {
    ...{ status: 409, body: { error: missing(), account: ref } },
  });
  f.state.unread = true;
  const unread = await f.w.post("launch", f.onIt());
  assert.deepEqual(unread, {
    status: 502,
    body: {
      error:
        "Ducky could not read the Codex accounts on The Linux computer. Nothing was started.",
      account: ref,
    },
  });
  assert.deepEqual(f.state.started, []);
  f.state.unread = false;
  // The one that the owner allowed is used, and never in place of the same account.
  assert.equal((await allow(f, "usual")).status, 200);
  await f.start(alone(f));
  f.state.accounts = right;
  await f.start(alone(f, { taskId: f.w.addTask() }));
  assert.deepEqual(f.state.used, ["usual", "far-id"]);
});

test("An account that was chosen there, or none, is the one of that computer", async (t) => {
  const f = await far(t);
  const chosen = (id: string, computer = f.computer) =>
    f.w.post(
      "launch",
      alone(f, { account: `${computer}_${id}`, taskId: f.w.addTask() }),
    );
  assert.equal((await chosen("usual")).status, 200);
  const gone = await chosen("gone");
  assert.equal(gone.status, 409);
  // No bot gave it, so the page names no account of this Mac.
  assert.equal(gone.body.account, undefined);
  assert.equal((await chosen("usual", "computer-00000000")).status, 409);
  // Older plans have `active`.
  for (const account of [undefined, "active"])
    await f.start(alone(f, { account, taskId: f.w.addTask() }));
  assert.deepEqual(f.state.used, ["usual", "usual", "usual"]);
  f.state.accounts = [at("company", "you")];
  const none = await f.w.post("launch", alone(f, { account: undefined }));
  assert.equal(none.status, 409);
  assert.match(none.body.error, /^Choose a Codex account/);
});

for (const how of ["sign-in", "allowed"] as const)
  test(`A plan waits for 20 days, and goes on by itself after: ${how}`, async (t) => {
    const f = await far(t);
    f.state.accounts = others;
    const request = await planned(f);
    await look(f);
    const card = {
      ...{ ...ref, computer: f.computer, detail: missing() },
      bot: request.bot!.id,
    };
    assert.deepEqual(await cards(f), [card]);
    // Each look keeps the card, also just after Ducky asked again.
    for (let minutes = 0; minutes < 12; minutes++) {
      await look(f);
      assert.deepEqual(await cards(f), [card]);
    }
    const told = (await f.w.read()).activity!.filter(
      (a) => a.kind === "tool-missing",
    );
    assert.equal(told.length, 1);
    for (let days = 0; days < 20; days++) await look(f, day);
    assert.deepEqual(await cards(f), [card]);
    assert.deepEqual(f.state.started, []);
    if (how === "sign-in") {
      f.state.accounts = right;
      await look(f, 6);
    } else {
      assert.equal((await allow(f, "usual")).status, 200);
      await look(f);
    }
    assert.equal(await stateOf(f, request), undefined);
    assert.deepEqual(f.state.used, [how === "sign-in" ? "far-id" : "usual"]);
  });

test("The next step of a workflow waits for its account, and then goes on", async (t) => {
  const f = await farWorld(t);
  f.w.state.inDucky = { summary: false };
  f.state.accounts = right;
  const request = await f.start(f.onIt());
  f.write(request);
  await f.w.observe();
  f.w.pass(1);
  f.write(request);
  f.state.accounts = others;
  await f.w.observe();
  await look(f);
  const { state } = await f.w.run();
  assert.ok(state.kind === "waiting", JSON.stringify(state));
  assert.equal(state.note, missing("Bot 2"));
  assert.equal(state.queue!.tool!.account, "codex");
  await look(f, 20 * day);
  await look(f);
  assert.equal((await f.w.run()).state.kind, "waiting");
  assert.equal(f.state.started.length, 1);
  f.state.accounts = right;
  await look(f, 6);
  await look(f);
  assert.deepEqual(f.state.used, ["far-id", "far-id"]);
});

test("A start whose account is missing keeps nobody else back", async (t) => {
  const f = await far(t);
  await f.w.limit({ type: "computer", id: f.computer, running: 1 });
  f.w.state.otherAccounts = ["work"];
  f.state.accounts = [...others, at("far-work", "work")];
  await planned(f);
  await look(f);
  const other = alone(f, { account: "work", taskId: f.w.addTask() });
  await f.w.plan("later", other);
  f.w.end("later");
  await look(f);
  assert.deepEqual(f.state.used, ["far-work"]);
});

test("A tool that is missing there is a missing tool, not a missing account", async (t) => {
  const f = await far(t);
  const request = await planned(f);
  f.state.accounts = others;
  f.state.tools = async () =>
    (await usualTools()).filter(({ id }) => id !== "codex");
  await look(f);
  await look(f);
  const [card] = await cards(f);
  assert.equal(card.account, undefined);
  assert.match(
    card.detail!,
    /^On The Linux computer: Paseo does not have Codex/,
  );
  const refused = await f.w.post("launch", alone(f));
  assert.equal(refused.status, 409);
  assert.equal(refused.body.account, undefined);
  assert.equal((await stateOf(f, request))!.kind, "waiting");
});

test("A plan whose accounts cannot be read there has no card, and tries again at the next look", async (t) => {
  const f = await far(t);
  const request = await planned(f);
  f.state.unread = true;
  await look(f);
  await look(f);
  assert.deepEqual(await cards(f), []);
  const state = (await stateOf(f, request))!;
  assert.ok(state.kind === "waiting", JSON.stringify(state));
  assert.match(state.note!, /^Ducky could not read the Codex accounts/);
  const told = (await f.w.read()).activity!;
  assert.ok(!told.some((a) => a.kind === "tool-missing"));
  assert.deepEqual(f.state.started, []);
  f.state.unread = false;
  await look(f);
  assert.deepEqual(f.state.used, ["far-id"]);
});

test("The owner can check the account of a card again", async (t) => {
  const f = await far(t);
  f.state.accounts = others;
  await planned(f);
  await look(f);
  const [{ detail, ...tool }] = await cards(f);
  assert.equal(detail, missing());
  const check = async () => {
    const { body } = await f.w.post("tools", tool);
    return body.tools.find((tool: { id: string }) => tool.id === "codex")
      .problem;
  };
  // The answer still says which bot it is, also the second time.
  assert.equal(await check(), missing());
  assert.equal(await check(), missing());
  f.state.accounts = right;
  assert.equal(await check(), undefined);
  await look(f);
  assert.deepEqual(f.state.used, ["far-id"]);
});

test("A message to an agent there does not wait for an account of this Mac with the same ID", async (t) => {
  const f = await farWorld(t);
  f.w.state.inDucky = { summary: false };
  // Its ID there is the one of another account of this Mac.
  f.state.accounts = [at("work", "codex")];
  f.w.state.otherAccounts = ["work"];
  const request = await f.start(f.onIt());
  const refused = await f.w.post("launch", {
    ...f.onIt({ account: "work", taskId: f.w.addTask(), bot: undefined }),
    workflow: undefined,
  });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  f.write(request);
  await f.w.observe();
  assert.equal(f.state.sent.length, 1);
});

test("What an agent there already has is an account of its computer", () => {
  const listener = (agentId: string) => ({
    ...{ agentId, launch: { orchestrator: "paseo", provider: "codex" } },
  });
  const launcher = (agentId: string, account: string) =>
    heardBy(
      listener(agentId) as Parameters<typeof heardBy>[0],
      { agentAccount: () => account } as unknown as Parameters<
        typeof heardBy
      >[1],
    )?.account;
  const computer = "computer-0a1b2c3d";
  const agent = agentOn(computer, "agent");
  // A plain ID would be the one of an account of this Mac.
  assert.equal(launcher(agent, "work"), accountOn(computer, "work"));
  assert.equal(
    launcher(agent, accountOn(computer, "work")),
    accountOn(computer, "work"),
  );
  assert.equal(launcher("agent", "work"), "work");
});

test("Each missing account has a card of its own", async (t) => {
  const f = await far(t);
  f.w.state.otherAccounts = ["work"];
  f.state.accounts = [...right, at("far-work", "work")];
  const work = alone(f, { account: "work", taskId: f.w.addTask() });
  await f.w.plan("before", work);
  await f.w.plan("before", alone(f));
  f.state.accounts = others;
  f.w.end("before");
  await look(f);
  assert.deepEqual((await cards(f)).map((c) => c.account).sort(), [
    "codex",
    "work",
  ]);
  const told = (await f.w.read()).activity!.filter(
    (a) => a.kind === "tool-missing",
  );
  assert.equal(new Set(told.map((a) => a.item)).size, 2);
});

test("A skill that one account has there says nothing about another account", async (t) => {
  const f = await far(t);
  await withWorkbench(f.w);
  f.w.state.otherAccounts = ["work"];
  f.state.accounts = [...right, at("far-work", "work")];
  const paseo = f.w.services.orchestrators.find((o) => o.id === "paseo")!;
  Object.assign(paseo, {
    skills: async ({ account, names }: { account: string; names: string[] }) =>
      names.map(() => (account === "far-id" ? "there" : "missing")),
  });
  await f.start(alone(f));
  const refused = await f.w.post(
    "launch",
    alone(f, { account: "work", taskId: f.w.addTask() }),
  );
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.match(refused.body.error, /^Codex does not have the plugin workbench/);
  // And the other way round.
  await f.start(alone(f, { taskId: f.w.addTask() }));
  assert.deepEqual(f.state.used, ["far-id", "far-id"]);
});

test("An account of another computer reaches the bots of the projects there, and no others", async (t) => {
  const { w, other } = await followed(t);
  const f = await farWorld(t, {}, "paseo", { w });
  f.state.accounts = right;
  const before = await bot(w, teamId, "Bot 1");
  const account = accountOn(f.computer, "usual");
  const next = { ...before, settings: { ...before.settings, account } };
  const request = all(saving(next));
  // The page cannot know that a project cannot use it, so the owner looks once more.
  const first = await send(w, clicked(await w.read(), request));
  const { seen } = first.body.confirm;
  assert.ok((await send(w, { ...request, seen })).body.saved);
  const accountAt = async (sourceId: string) =>
    (await bot(w, sourceId, "Bot 1")).settings.account;
  assert.equal(await accountAt(w.root), account);
  assert.equal(await accountAt(other), before.settings.account);
});

test("The checks of Ducky know the folders of the projects there, and each start needs its own", async (t) => {
  const f = await farWorld(...([t, {}, "paseo"] as const), {
    hasOwnChecks: false,
  });
  f.state.accounts = right;
  f.there.there.platform = "darwin";
  Object.assign(f.there.programs, {
    gh: () => "",
    paseo: () => ({ serverId: "one", home: "~/.paseo" }),
  });
  const check = async () => {
    const { body } = await f.w.post("computers/check", { id: f.computer });
    assert.ok(body.items, JSON.stringify(body));
    return body.items.find((i: { what: string }) => i.what === "Folders");
  };
  assert.deepEqual(await check(), { what: "Folders", ok: true });
  // Git still answers there, and macOS asks on its screen before the folder can be read.
  const { disk } = f.there.link;
  const list = disk.list.bind(disk);
  disk.list = (path) =>
    path === f.root ? Promise.reject(new ComputerSlow(f.computer)) : list(path);
  assert.equal((await check()).ok, false);
  const { project } = f.w;
  const bot = {
    ...{ ...f.w.bots[0], id: uuid(80), name: "Teammate" },
    kind: kindFor(chatJob),
  };
  await f.w.post("bots", { type: "save", bots: [bot] });
  const talk = {
    ...{ type: "start" as const, id: uuid(90), projectId: project.id },
    ...{ orchestrator: "paseo" as const, provider: "codex" },
    ...{ account: "codex", instructions: "What is next?" },
    bot: { id: bot.id, instructions: bot.instructions },
  };
  const run = {
    ...{ requestId: uuid(91), orchestrator: "paseo" as const },
    ...{ provider: "codex", account: "codex", profile: "custom" as const },
    ...{ taskId: "example/app#1", instructions: "Look at it." },
  };
  const where = { ...project, computer: f.computer };
  for (const [path, body] of [
    ["launch", alone(f)],
    ["chats", { ...talk, prompt: chatPrompt(where, talk, false) }],
    [
      "action",
      { ...run, type: "start", prompt: globalPrompt(run, f.computer) },
    ],
  ] as const) {
    const answer = await f.w.post(path, body);
    assert.equal(answer.status, 409, path);
    assert.match(
      answer.body.error,
      /^macOS can be waiting for an answer/,
      path,
    );
  }
  assert.deepEqual(f.state.started, []);
});
