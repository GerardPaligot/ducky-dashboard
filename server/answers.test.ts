import "./fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createOrca } from "./orchestrators/orca.ts";
import { createPaseo } from "./orchestrators/paseo.ts";
import { createDucky } from "./server.ts";

type Entry = Record<string, unknown>;

// One Paseo agent and one Orca agent in the same checkout. Each command that is not
// a list is kept in `reads`.
async function world(t: TestContext) {
  const { PASEO_HOME, PASEO_HOST } = process.env;
  t.after(() => {
    for (const [name, value] of Object.entries({ PASEO_HOME, PASEO_HOST }))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  });
  delete process.env.PASEO_HOST;
  const home = realpathSync(mkdtempSync(join(tmpdir(), "ducky-answers-")));
  process.env.PASEO_HOME = home;
  const root = join(home, "app");
  mkdirSync(root);
  const db = new DatabaseSync(join(home, "paseo.db"));
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE timeline_scopes (id INTEGER PRIMARY KEY, agent_id TEXT,
      subagent_id TEXT, provider_switch TEXT);
    INSERT INTO timeline_scopes VALUES (1, 'one', NULL, NULL);
  `);
  const state = {
    db,
    root,
    status: "idle",
    items: [] as Entry[],
    entries: [] as Entry[],
    kind: "chat",
    limited: false,
    down: false,
    silent: undefined as Error | undefined,
    reads: [] as string[][],
  };
  const read = (args: string[], answer: unknown) => {
    state.reads.push(args);
    if (state.silent) throw state.silent;
    return answer;
  };
  const paseo = createPaseo(async (args) => {
    if (state.down) throw Error();
    if (args[0] === "project")
      return [{ projectId: "p", name: "App", path: root, kind: "git" }];
    if (args[0] === "workspace")
      return [{ workspaceId: "w", name: "Main", project: "App", cwd: root }];
    if (args[0] === "daemon") throw Error();
    if (args[0] === "ls")
      return [
        {
          id: "one",
          name: "One",
          provider: "codex",
          status: state.status,
          updatedAt: "2026-01-01",
          cwd: root,
          workspaceId: "w",
        },
      ];
    return read(args, { agentId: "one", items: state.items });
  });
  const orca = createOrca(async (args) => {
    if (args[1] === "ps")
      return {
        truncated: false,
        worktrees: [
          {
            hostId: "local",
            workspaceKind: "git",
            isMainWorktree: true,
            repoId: "r",
            repo: "app",
            path: root,
            agents: [
              {
                paneKey: "pane",
                orcaSessionId: "two",
                state: state.status === "idle" ? "done" : "working",
                agentType: "claude",
                updatedAt: 1,
              },
            ],
          },
        ],
      };
    if (args[1] === "list") return { truncated: false, agents: [] };
    return read(args, {
      kind: state.kind,
      entries: state.entries,
      limited: state.limited,
    });
  });
  const { local } = createDucky({
    ...fakeServices,
    dbPath: join(home, "ducky.sqlite"),
    orchestrators: [paseo, orca],
    readSources: async () => ({ tasks: [], prs: [], issues: [], errors: {} }),
  });
  local.listen(0, "127.0.0.1");
  t.after(() => local.close());
  await once(local, "listening");
  const address = local.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const { csrf } = await fetch(origin + "/api/snapshot").then((r) => r.json());
  const select = async (ids: string[]) => {
    const reply = await fetch(origin + "/api/selection", {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "x-ducky-token": csrf,
      },
      body: JSON.stringify({ ids, listed: [root] }),
    });
    assert.equal(reply.status, 200);
  };
  await select([root]);
  const ask = async (id: string) => {
    const reply = await fetch(origin + "/api/answer?id=" + id);
    return { status: reply.status, body: await reply.json() };
  };
  return Object.assign(state, { ask, select });
}

test("The answer is only what the agent wrote last", async (t) => {
  const w = await world(t);
  w.items = [
    { type: "assistant_message", text: "Earlier" },
    { type: "assistant_message", text: "**Done**" },
    { type: "reasoning", text: "Private thought" },
    { type: "user_message", text: "Thanks" },
  ];
  w.entries = [
    { kind: "message", role: "assistant", text: "Earlier" },
    { kind: "message", role: "assistant", text: "# Ready" },
    { kind: "tool", name: "Bash", state: "done", shortened: true },
    { kind: "message", role: "system", text: "Compacted" },
    { kind: "message", role: "user", text: "Thanks" },
  ];
  const done = { whole: true, working: false };
  assert.deepEqual(await w.ask("one"), {
    status: 200,
    body: { text: "**Done**", ...done },
  });
  assert.deepEqual(await w.ask("two"), {
    status: 200,
    body: { text: "# Ready", ...done },
  });
  // Nothing else was asked, so no agent was started, stopped or marked as read.
  assert.deepEqual(w.reads, [
    ["logs", "one", "--filter", "text", "--json"],
    ["agent", "read", "orca_session_id:two", "--limit", "100"],
  ]);
});

test("A Paseo answer returned in several parts is shown whole", async (t) => {
  const w = await world(t);
  w.items = [
    { type: "assistant_message", text: "Earlier", messageId: "a" },
    { type: "assistant_message", text: "# Done\n\nAll", messageId: "b" },
    { type: "reasoning", text: "Private thought" },
    { type: "user_message", text: "Thanks", messageId: "b" },
    { type: "assistant_message", text: " tests pass.", messageId: "b" },
    { type: "assistant_message", text: "\n", messageId: "b" },
  ];
  assert.deepEqual((await w.ask("one")).body, {
    text: "# Done\n\nAll tests pass.\n",
    whole: true,
    working: false,
  });
});

test("An agent that works has no final answer yet, or no answer at all", async (t) => {
  const w = await world(t);
  w.status = "running";
  w.items = [{ type: "user_message", text: "Start" }];
  for (const id of ["one", "two"])
    assert.deepEqual((await w.ask(id)).body, { whole: true, working: true });
});

test("An answer that Orca cut or left out is never called complete", async (t) => {
  const w = await world(t);
  const answer = async () => (await w.ask("two")).body;
  const cut = {
    kind: "message",
    role: "assistant",
    text: "A",
    shortened: true,
  };
  w.limited = true;
  w.entries = [cut];
  assert.deepEqual(await answer(), { text: "A", whole: false, working: false });
  // It does not mark the message that it cut in a terminal.
  w.kind = "terminal";
  w.entries = [{ ...cut, shortened: undefined }];
  assert.deepEqual(await answer(), { text: "A", whole: false, working: false });
  w.kind = "chat";
  assert.equal((await answer()).whole, true);
  // Orca puts a note in place of a message that is too large.
  w.entries = [
    { ...cut, shortened: false },
    { kind: "message", role: "system", text: "Too large", shortened: true },
  ];
  assert.deepEqual(await answer(), { whole: false, working: false });
  // The answer can be before the entries that Orca returned.
  w.entries = [{ kind: "tool", name: "Bash", state: "done" }];
  assert.deepEqual(await answer(), { whole: false, working: false });
});

test("Ducky does not ask Paseo when that would start the agent", async (t) => {
  const w = await world(t);
  const refused = async () => {
    const { status, body } = await w.ask("one");
    assert.equal(status, 409);
    assert.match(body.error, /Open it in Paseo/);
  };
  w.db.exec("UPDATE timeline_scopes SET provider_switch = '{}'");
  await refused();
  // Only the conversation of a subagent is stored.
  w.db.exec(
    "UPDATE timeline_scopes SET provider_switch = NULL, subagent_id = 'child'",
  );
  await refused();
  assert.deepEqual(w.reads, []);
  w.db.exec("UPDATE timeline_scopes SET subagent_id = NULL");
  assert.equal((await w.ask("one")).status, 200);
  assert.equal(w.reads.length, 1);
});

test("Ducky does not read the answer of a Paseo agent on another host", async (t) => {
  const w = await world(t);
  process.env.PASEO_HOST = "elsewhere";
  await w.select(["elsewhere:" + w.root]);
  const { status, body } = await w.ask("one");
  assert.equal(status, 409);
  assert.match(body.error, /on another host.*Open it in Paseo/);
  assert.deepEqual(w.reads, []);
});

test("The agent of a hidden project cannot be read", async (t) => {
  const w = await world(t);
  await w.select([]);
  for (const id of ["one", "two", "other"])
    assert.equal((await w.ask(id)).status, 404);
  assert.deepEqual(w.reads, []);
});

test("A tool that does not answer says so, without its output", async (t) => {
  const w = await world(t);
  w.silent = Error("private words");
  for (const [id, name] of [
    ["one", "Paseo"],
    ["two", "Orca"],
  ]) {
    const { status, body } = await w.ask(id);
    assert.equal(status, 502);
    assert.match(body.error, RegExp(`^${name} did not answer`));
    assert.doesNotMatch(body.error, /private/);
  }
  // Then its agents are not listed either, which does not mean that they are gone.
  w.down = true;
  assert.equal((await w.ask("one")).status, 502);
});

test("An agent that Orca cannot read is not a silent Orca", async (t) => {
  const w = await world(t);
  for (const [code, status] of [
    ["agent_unknown", 409],
    ["agent_invalid_id", 409],
    ["agent_no_transcript", 409],
    ["runtime_unavailable", 502],
  ] as const) {
    const stdout = JSON.stringify({ ok: false, error: { code } });
    w.silent = Object.assign(Error(), { stdout });
    assert.equal((await w.ask("two")).status, status);
  }
});
