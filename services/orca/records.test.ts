import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { folder } from "../../testing/folder.ts";
import { diskHere } from "../../server/computers/disk.ts";
import { diskOf } from "../../server/computers/disk-there.ts";
import { pretend } from "../../server/computers/pretend.fixture.ts";
import { conversation } from "../../server/readers/antigravity.fixture.ts";
import { openRecords } from "../../server/records.ts";
import { agentOn, placeOn } from "../../shared/places.ts";
import { folderOfOrca } from "./there.fixture.ts";
import { createOrca, orcaOn } from "./server.ts";

// The database of Orca, with the parts of it that hold a conversation.
function orca(rows: Record<string, unknown> = {}) {
  const home = folder("orca-data");
  const db = new DatabaseSync(join(home, "agent-session-domain.db"));
  db.exec(
    "CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT NOT NULL)",
  );
  for (const [id, record] of Object.entries(rows))
    db.prepare("INSERT INTO agent_session_records VALUES (?,?)").run(
      ...[id, typeof record === "string" ? record : JSON.stringify(record)],
    );
  const tool = createOrca(() => Promise.reject(Error("No command")), home);
  return { db, home, records: async (...ids: string[]) => tool.records!(ids) };
}

const record = (provider: string, handles: object[], path?: string) => ({
  provider,
  accountHome: path && { variable: "CLAUDE_CONFIG_DIR", path },
  providerHandleChain: handles.map((handle) => ({ handle })),
  lastTurn: { prompt: "secret" },
});

test("Orca says where each agent keeps its conversations, or that it does not know, and nothing else", async (t) => {
  const o = orca({
    one: record(
      "claude",
      [{ sessionId: "s1" }, { sessionId: "s2" }, { sessionId: "s1" }],
      "/profiles/a/home",
    ),
    two: record("codex", [{ threadId: "t1" }]),
    new: record("claude", []),
    sample: record("sample", [{ nativeId: "n1" }]),
    // Its conversations have a form that Ducky does not know, and it reads none of them.
    strange: record("sample", [{ id: "n2" }]),
    other: record("claude", [{ sessionId: "s3" }]),
  });
  t.after(() => o.db.close());
  assert.deepEqual(await o.records("one", "two", "new", "sample", "strange"), [
    { agentId: "new", unread: true },
    {
      ...{ agentId: "one", provider: "claude", home: "/profiles/a/home" },
      sessions: ["s1", "s2"],
    },
    ...[
      { agentId: "sample", sessions: ["n1"] },
      { agentId: "strange", sessions: [] },
    ].map((r) => ({ ...r, provider: "sample", home: undefined })),
    ...[{ agentId: "two", provider: "codex", home: undefined }].map((r) => ({
      ...{ ...r, sessions: ["t1"] },
    })),
  ]);
});

test("Only an agent of Antigravity can have its conversations in the data of Orca", async (t) => {
  const o = orca({
    one: record("antigravity", [{ nativeId: "n1" }]),
    two: record("codex", [{ threadId: "t1" }]),
    // It has no conversation yet, so nobody can read it.
    new: record("antigravity", []),
  });
  t.after(() => o.db.close());
  const found = await o.records("one", "two", "new");
  assert.deepEqual(
    found.map((r) => [r.agentId, "unread" in r || (r.also ?? "none")]),
    [
      ["new", true],
      ["one", ["agy-sessions", "antigravity-chat"].map((n) => join(o.home, n))],
      ["two", "none"],
    ],
  );
});

test("A record of Orca with another format is not read, and a new database is a failure", async (t) => {
  const o = orca({
    one: { provider: "claude", chain: ["s1"] },
    two: record("claude", [{ sessionId: "s2" }]),
  });
  t.after(() => o.db.close());
  assert.deepEqual(
    (await o.records("one", "two", "gone")).map((r) => [
      r.agentId,
      "unread" in r,
    ]),
    [
      ["one", true],
      ["two", false],
    ],
  );
  o.db.exec("ALTER TABLE agent_session_records RENAME TO sessions");
  await assert.rejects(o.records("two"));
});

test("Without the database of Orca, no record is known", async () => {
  const tool = createOrca(
    () => Promise.reject(Error("No command")),
    folder("orca-data"),
  );
  assert.deepEqual(await tool.records!(["one"]), []);
});

test("The conversations of Antigravity on another computer are found in the Orca there", async () => {
  const there = pretend();
  const db = there.database(folderOfOrca + "/agent-session-domain.db");
  db.exec(
    "CREATE TABLE agent_session_records (session_id TEXT, record_json TEXT)",
  );
  db.prepare("INSERT INTO agent_session_records VALUES ('one', ?)").run(
    JSON.stringify(record("antigravity", [{ nativeId: "n1" }])),
  );
  db.close();
  const path = folderOfOrca + "/agy-sessions/x/conversations/n1.db";
  conversation(there.path(path)).close();
  const tool = orcaOn(
    there.link,
    undefined,
    "Linux",
    { folder: folder("no-orca") },
    () => Promise.reject(Error("No command")),
  );
  const [found] = await tool.records!(["one"]);
  assert.ok(!("unread" in found));
  assert.deepEqual(found.also, [
    ...[folderOfOrca + "/agy-sessions", folderOfOrca + "/antigravity-chat"],
  ]);
  const records = openRecords(
    diskOf(diskHere, () => there.link.disk),
    folder("home"),
    () => there.there.home,
  );
  const agent = { ...found, agentId: agentOn(there.computer, "one") };
  const { files } = (await records.locate([agent])).get(agent)!;
  assert.deepEqual(
    files.map((file) => file.path),
    [placeOn(there.computer, path)],
  );
});
