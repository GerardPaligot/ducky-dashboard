import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { folder } from "../testing/folder.ts";
import { createOrca } from "../services/orca/server.ts";
import { createPaseo } from "../services/paseo/server.ts";
import { approveMethod, fillApproval } from "../shared/approval.ts";
import { fillLook, lookMethod } from "../shared/blocked.ts";
import { comparisonPrompt } from "../shared/bug-tests.ts";
import { fillName, nameRule } from "../shared/branches.ts";
import { chatPrompt, fillLead } from "../shared/chat.ts";
import * as compass from "../shared/compass.ts";
import {
  endMethod,
  fillEnd,
  fillJudge,
  judgeMethod,
} from "../shared/completions.ts";
import { checkMethod, fillCheck } from "../shared/final.ts";
import { finderMethod } from "../shared/garden.ts";
import { lessonMethod } from "../shared/lessons.ts";
import { fillLocal, fixRules, reviewRules } from "../shared/local.ts";
import { publishPrompt } from "../shared/publish.ts";
import { reportRules } from "../shared/reports.ts";
import { choicePrompt } from "../shared/reviewer-choice.ts";
import { talkMessage } from "../shared/talks.ts";
import { type KeyKind } from "./access.ts";
import { withKeys } from "./keys.fixture.ts";
import { aboutKeys, newKey, openKeyFiles } from "./keys.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { NotStarted } from "./refusal.ts";
import { leadWorld } from "./roadmaps.fixture.ts";
import { automatic, world, type World } from "./workflows.fixture.ts";

const address = "http://127.0.0.1:4000";
const blanks = (text: string) => (key: string) =>
  fillLocal(text, { address, key, fixKey: key, pull: "7" });
const given = (key: string) => ({ address, key });

// The real text of each prompt, filled as the server does. A new kind of key fails the
// types until its prompt is here.
const prompts: Record<KeyKind, ((key: string) => string)[]> = {
  lead: [
    (key) =>
      fillLead(
        chatPrompt(
          {
            name: "App",
            repository: "example/app",
            tasks: { tracker: "github" },
          },
          { bot: { id: "", instructions: "" }, instructions: "" },
          false,
          "project-lead",
        ),
        address,
        key,
      ),
  ],
  talk: [(key) => talkMessage("id", "check", "Is it done?", address, key)],
  name: [(key) => fillName(nameRule("example/app"), given(key))],
  end: [
    (key) =>
      fillEnd(
        endMethod({ profile: "auto", taskId: "example/app#1" }),
        address,
        key,
      ),
  ],
  judge: [(key) => fillJudge(judgeMethod(), address, key)],
  check: [(key) => fillCheck(checkMethod({}, "example/app"), address, key)],
  choice: [
    (key) =>
      choicePrompt({
        ...{ address, key, bots: [], reviewers: [], files: [] },
        commit: "a".repeat(40),
      }),
  ],
  block: [(key) => fillLook(lookMethod(), address, key)],
  design: [(key) => fillApproval(approveMethod(), address, key)],
  review: [
    (key) =>
      blanks(reviewRules({ profile: "reviewer", prNumber: 7 }, "example/app"))(
        key,
      ),
    (key) => blanks(reportRules("alone", "auto"))(key),
  ],
  compare: [(key) => blanks(comparisonPrompt("a".repeat(40)))(key)],
  fix: [(key) => blanks(fixRules({}, "topic", "example/app"))(key)],
  lesson: [
    (key) =>
      lessonMethod({
        ...given(key),
        principles: "PRINCIPLES.md",
        repository: "example/app",
      }),
  ],
  garden: [
    (key) => finderMethod({ ...given(key), principles: "PRINCIPLES.md" }),
  ],
  compass: [
    (key) => compass.finderMethod(address, key),
    (key) => compass.writerMethod(address, key),
    (key) => compass.testerMethod(address, key),
  ],
};

const agent = {} as Parameters<Orchestrator["send"]>[0];
const source = { root: "/app", name: "App", handle: "app" };
const input = (prompt: string) => ({
  ...{ requestId: "r", provider: "codex" as const, account: "codex" },
  ...{ name: "Bot", prompt },
});
const ready = async () => {};

// A tool that records what it gets, behind the guard.
function guarded(more: Partial<Orchestrator> = {}) {
  const got: unknown[][] = [];
  const keep = async (...args: unknown[]) => {
    got.push(args);
    return { agentId: "a", workspaceId: "w" };
  };
  const dbPath = join(folder("keys"), "ducky.sqlite");
  const files = openKeyFiles(dbPath);
  const tool = files.guard({
    ...{ launch: keep, launchIn: keep, send: keep, ...more },
  } as unknown as Orchestrator);
  const keys = dbPath.replace(/\.sqlite$/, "-keys");
  return { tool, got, files, keys };
}

const all = (tool: Orchestrator, prompt: () => string) => [
  () => tool.launch(source, "main", "branch", input(prompt()), ready),
  () => tool.launchIn("w", input(prompt()), ready),
  () => tool.send(agent, prompt(), ready),
];

const promptIn = (args: unknown[]) =>
  args
    .map((a) => (typeof a === "object" && a && "prompt" in a ? a.prompt : a))
    .find((a) => typeof a === "string" && a.includes(aboutKeys)) as string;

test("No kind of key is in an argument of a tool, and its file has it", async () => {
  for (const [kind, texts] of Object.entries(prompts))
    for (const text of texts) {
      const { tool, got } = guarded();
      for (const place of [0, 1, 2]) {
        const key = newKey();
        const prompt = text(key);
        assert.ok(prompt.includes("Authorization: Bearer " + key), kind);
        await all(tool, () => prompt)[place]();
        const args = got.at(-1)!;
        assert.ok(!JSON.stringify(args).includes(key), kind);
        const safe = promptIn(args);
        assert.ok(safe.endsWith(aboutKeys), kind);
        assert.equal(withKeys(safe), prompt, kind);
      }
    }
});

test("A key in another form starts and sends nothing", async () => {
  const forms = [
    (key: string) => `curl ${address}/?key=${key}`,
    (key: string) => `curl -u ducky:${key} ${address}`,
    (key: string) => key,
    // Beside the usual form.
    (key: string) => `-H "Authorization: Bearer ${key}" and ${key}`,
  ];
  for (const form of forms) {
    const { tool, got, keys } = guarded();
    const prompt = form(newKey());
    for (const call of all(tool, () => prompt))
      await assert.rejects(call, /in a form that others could read/);
    assert.equal(got.length, 0);
    assert.deepEqual(readdirSync(keys, { withFileTypes: false }).length, 0);
  }
});

test("An answer inside a turn cannot have a key", async () => {
  const replies: unknown[] = [];
  const { tool } = guarded({
    reply: async (...args) => void replies.push(args),
  });
  await assert.rejects(
    tool.reply!("a", "ask", { question: "It is " + newKey() }),
    NotStarted,
  );
  assert.equal(replies.length, 0);
  await tool.reply!("a", "ask", { question: "Yes" });
  assert.equal(replies.length, 1);
});

test("A tool without answers stays without them", () => {
  assert.equal(guarded().tool.reply, undefined);
  assert.equal(
    typeof guarded({ reply: async () => {} }).tool.reply,
    "function",
  );
});

test("A prompt without a key stays as it is", async () => {
  const { tool, got } = guarded();
  await tool.send(agent, "Count.", ready);
  assert.equal(got[0][1], "Count.");
});

test("Only one place of the server makes keys", () => {
  const found = readdirSync("server", { recursive: true, encoding: "utf8" })
    .filter(
      (file) =>
        /\.ts$/.test(file) &&
        !/\.(test|fixture)\.ts$/.test(file) &&
        readFileSync(join("server", file), "utf8").includes("randomBytes("),
    )
    .sort();
  assert.deepEqual(found, [
    "bug-tests-answers.ts",
    "context.ts",
    "keys.ts",
    "storage/devices.ts",
  ]);
});

const rights = (path: string) => statSync(path).mode & 0o777;
const send = (tool: Orchestrator) =>
  tool.send(agent, `-H "Authorization: Bearer ${newKey()}"`, ready);

test("Only the owner can open the files and their folder", async () => {
  for (const before of [false, true]) {
    const { tool, keys } = guarded();
    if (before) {
      mkdirSync(keys);
      chmodSync(keys, 0o755);
    }
    await send(tool);
    assert.equal(rights(keys), 0o700);
    const [file] = readdirSync(keys);
    assert.match(file, /^[0-9a-f-]{36}\.header$/);
    assert.equal(rights(join(keys, file)), 0o600);
  }
});

test("A link in the place of the folder is refused", async () => {
  const { tool, got, keys } = guarded();
  const elsewhere = folder("elsewhere");
  symlinkSync(elsewhere, keys);
  await assert.rejects(send(tool), /could not keep the key/);
  assert.equal(got.length, 0);
  assert.deepEqual(readdirSync(elsewhere), []);
});

test("A folder whose name a shell would read is refused", async () => {
  const files = openKeyFiles(join(folder("keys"), "$HOME", "ducky.sqlite"));
  const tool = files.guard({
    send: async () => assert.fail("The tool got the prompt."),
  } as unknown as Orchestrator);
  await assert.rejects(send(tool), /could not keep the key/);
  assert.deepEqual(readdirSync(files.folder()!), []);
});

test("Without a database, the files go when Ducky stops", async () => {
  const files = openKeyFiles();
  assert.equal(files.folder(), undefined);
  await send(
    files.guard({ send: async () => ({}) } as unknown as Orchestrator),
  );
  const keys = files.folder()!;
  assert.equal(readdirSync(keys).length, 1);
  files.close();
  assert.throws(() => statSync(keys), /ENOENT/);
});

test("A file is held until its tool answered, and goes if nothing started", async () => {
  for (const [error, left] of [
    [new NotStarted("No."), 0],
    [new Error("Lost."), 1],
  ] as const) {
    let held: boolean | undefined;
    const g = guarded({
      async send() {
        held = g.files.isHeld(join(g.keys, readdirSync(g.keys)[0]));
        throw error;
      },
    });
    await assert.rejects(send(g.tool), error);
    assert.equal(held, true);
    assert.equal(readdirSync(g.keys).length, left);
    for (const file of readdirSync(g.keys))
      assert.equal(g.files.isHeld(join(g.keys, file)), false);
  }
});

const keysOf = (w: World) => w.dbPath.replace(/\.sqlite$/, "-keys");

// A file in the place of the folder, so that no key can be written.
function block(w: World) {
  const keys = keysOf(w);
  rmSync(keys, { recursive: true, force: true });
  mkdirSync(dirname(keys), { recursive: true });
  writeFileSync(keys, "");
}

const why = /Ducky could not keep the key of this agent in a file/;
const noKey = (value: unknown) =>
  assert.doesNotMatch(JSON.stringify(value), /[\w-]{43}/);

test("A launch starts nothing without the file of its key", async (t) => {
  const w = await world(t);
  block(w);
  const { status, body } = await w.post("launch", w.approved());
  assert.equal(status, 409);
  assert.match(body.error, why);
  noKey(body.error);
  assert.equal(w.state.started.length, 0);
  const { assignments = [] } = await w.read();
  assert.ok(assignments.every((a) => a.status !== "started"));
});

test("A conversation starts nothing without the file of its key", async (t) => {
  const l = await leadWorld(t);
  block(l.w);
  const { status, body } = await l.w.post(
    "chats",
    l.talk({ replaces: l.conversation.id }),
  );
  assert.equal(status, 409);
  assert.match(body.error, why);
  noKey(body.error);
  assert.equal(l.w.state.started.length, 0);
});

test("A message of a workflow waits without the file of its key", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  block(w);
  await w.observe();
  assert.equal(w.state.sent.length, 0);
  const { state } = await w.run();
  assert.match(JSON.stringify(state), why);
  noKey(state);
});

test("Open PR sends nothing without the file of its key", async (t) => {
  const w = await world(t, { openPR: false });
  const request = await w.launch();
  w.write(request);
  await w.observe();
  const { agents } = await w.read();
  const { id, unsent, updatedAt } = agents.find((a) => a.unsent)!;
  const prompt = publishPrompt(unsent!, false);
  block(w);
  const { status, body } = await w.post("publish", {
    ...{ requestId: crypto.randomUUID(), agentId: id, updatedAt },
    ...{ draft: false, prompt },
  });
  assert.equal(status, 409);
  assert.match(body.error, why);
  noKey(body.error);
  assert.equal(w.state.sent.length, 0);
});

test("Each key of a message has its own file, and both work", async () => {
  const { tool, got, keys } = guarded();
  const [first, second] = [newKey(), newKey()];
  const prompt = [prompts.talk[0](first), prompts.check[0](second)].join("\n");
  await tool.send(agent, prompt, ready);
  assert.equal(readdirSync(keys).length, 2);
  assert.equal(withKeys(promptIn(got[0])), prompt);
});

// The calls of each real tool that give the prompt to a command, with the answers of a tool
// that says nothing. The start of Orca is in the test of its service.
for (const [create, places] of [
  [createPaseo, [1, 2]],
  [createOrca, [2]],
] as const)
  test(`No key is in an argument of a command of ${create.name}`, async () => {
    const commands: string[][] = [];
    const run = async (args: string[]) => (commands.push(args), {});
    const files = openKeyFiles(join(folder("keys"), "ducky.sqlite"));
    const tool = files.guard(create(run, folder("tool")));
    const calls = all(tool, () => prompts.end[0](newKey()));
    for (const place of places) {
      commands.length = 0;
      await assert.rejects(calls[place]);
      const given = JSON.stringify(commands);
      assert.ok(given.includes(".header"), "no prompt in the command");
      assert.doesNotMatch(given, /Bearer [\w-]{43}/);
    }
  });
