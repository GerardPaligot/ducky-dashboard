import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createOrca } from "../orca/server.ts";
import { createPaseo } from "./server.ts";

type Row = [
  type: string,
  more?: { turn?: string; metrics?: true; text?: string },
];

const user: Row = ["user_message", { turn: "1" }];
const answer: Row = ["assistant_message", { turn: "1" }];
const completed: Row = ["assistant_message", { turn: "1", metrics: true }];

function history(rows: Row[]) {
  const home = folder("timeline");
  const db = new DatabaseSync(join(home, "paseo.db"));
  db.exec(`
    CREATE TABLE timeline_scopes (id INTEGER PRIMARY KEY, agent_id TEXT, subagent_id TEXT);
    CREATE TABLE timeline_rows (scope_id INTEGER, seq_start INTEGER, retired_by INTEGER,
      turn_id TEXT, item_type TEXT, row TEXT);
    INSERT INTO timeline_scopes VALUES (1,'a1',NULL), (2,'a1','child');
    INSERT INTO timeline_rows VALUES (2,9,NULL,'1','assistant_message','{"turnMetrics":[{}]}');
  `);
  const add = db.prepare("INSERT INTO timeline_rows VALUES (1,?,NULL,?,?,?)");
  rows.forEach(([type, more = {}], i) =>
    add.run(
      i,
      more.turn ?? null,
      type,
      JSON.stringify({
        item: { text: more.text },
        ...(more.metrics && { turnMetrics: [{ label: "Model" }] }),
      }),
    ),
  );
  db.close();
  return home;
}

// The database of Paseo comes from its environment.
function inPaseo(t: TestContext) {
  const { PASEO_HOME, PASEO_HOST } = process.env;
  t.after(() => {
    for (const [name, value] of Object.entries({ PASEO_HOME, PASEO_HOST }))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  });
  delete process.env.PASEO_HOST;
}

test("Paseo confirms only a turn that completed and is still the last one", async (t) => {
  inPaseo(t);
  const { completed: ask } = createPaseo(async () => []);
  const check = (rows: Row[], id = "a1") => {
    process.env.PASEO_HOME = history(rows);
    return ask(id);
  };
  assert.equal(await check([user, completed]), true);
  // Paseo closes forgotten tool calls much later, without a turn.
  assert.equal(await check([user, completed, ["tool_call"]]), true);
  // Codex repeats its warnings in a turn of their own when it opens again.
  assert.equal(
    await check([user, completed, ["notification", { turn: "2" }]]),
    true,
  );
  // Stopped during its first turn, or during a later one.
  assert.equal(await check([user, answer]), false);
  assert.equal(await check([user, completed, ["user_message"]]), false);
  assert.equal(
    await check([user, completed, ["tool_call", { turn: "2" }]]),
    false,
  );
  assert.equal(await check([user, completed], "other"), false);
  process.env.PASEO_HOME = folder("empty");
  await assert.rejects(ask("a1"));
  process.env.PASEO_HOME = history([user, completed]);
  process.env.PASEO_HOST = "elsewhere";
  await assert.rejects(ask("a1"));
});

test("Orca confirms only a successful end without an interruption", async () => {
  const check = (more: object, id = "s1") =>
    createOrca(async () => ({
      truncated: false,
      worktrees: [
        {
          hostId: "local",
          workspaceKind: "git",
          repoId: "r",
          repo: "App",
          path: "/ducky-test/app",
          agents: [
            {
              paneKey: "p1",
              orcaSessionId: "s1",
              state: "done",
              agentType: "claude",
              updatedAt: 1,
              interrupted: false,
              mainAgent: { outcome: "success" },
              ...more,
            },
          ],
        },
      ],
    })).completed(id);
  assert.equal(await check({}), true);
  assert.equal(await check({ interrupted: true }), false);
  assert.equal(await check({ mainAgent: { outcome: "failure" } }), false);
  assert.equal(await check({ mainAgent: null }), false);
  assert.equal(await check({ state: "working" }), false);
  await assert.rejects(check({}, "gone"));
});

test("Paseo says which message began the last turn, and not one in the middle of it", async (t) => {
  inPaseo(t);
  const { asker } = createPaseo(async () => []);
  const says = (turn: string, text: string): Row => [
    "user_message",
    { turn, text },
  ];
  const ask = (rows: Row[], id = "a1") => {
    process.env.PASEO_HOME = history(rows);
    return asker!(id);
  };
  const first = [says("1", "First"), completed];
  assert.deepEqual(await ask([...first, says("2", "Second")]), {
    ...{ text: "Second", sure: true },
  });
  assert.equal(
    (await ask([says("1", "First"), answer, says("1", "Second")])).text,
    "First",
  );
  // A command in the background ended, which is no message.
  const woken: Row = ["notification", { turn: "2" }];
  assert.equal((await ask([...first, woken])).text, undefined);
  assert.equal(
    (await ask([...first, woken, says("2", "Second")])).text,
    undefined,
  );
  assert.equal((await ask(first, "other")).text, undefined);
  process.env.PASEO_HOST = "elsewhere";
  await assert.rejects(asker!("a1"), /Another host/);
});

test("Orca only knows the last message, and is never sure of it", async () => {
  type Entry = { role: string; text: string };
  const ask = (...entries: Entry[]) =>
    createOrca(async () => ({
      ...{ kind: "conversation", limited: false },
      entries: entries.map((e) => ({ kind: "message", ...e })),
    })).asker!("s1");
  const owner = { role: "user", text: "Stop it." };
  const agent = { role: "assistant", text: "Done." };
  assert.deepEqual(await ask(owner, agent), { text: "Stop it." });
  assert.deepEqual(
    await ask(owner, { role: "system", text: "A command ended." }, agent),
    {},
  );
  assert.deepEqual(await ask(agent), {});
});
