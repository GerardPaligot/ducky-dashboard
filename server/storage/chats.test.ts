import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createChats } from "../chats.ts";
import { type SavedChat } from "./chats.ts";
import { openStores } from "./index.ts";
import { withServices } from "../../shared/services.ts";

const projectId = crypto.randomUUID();

const saved = (agentId: string, more: Partial<SavedChat> = {}): SavedChat => ({
  ...{ id: crypto.randomUUID(), projectId, orchestrator: "paseo", agentId },
  ...{ botId: null, ...more },
});

// A file that this version and the previous one open in turn, never together.
function world(t: TestContext) {
  const path = join(folder("chats"), "db");
  const close: (() => void)[] = [];
  t.after(() => close.forEach((step) => step()));
  // What the page shows after this version starts.
  const now = () => {
    const stores = openStores(path);
    close.push(stores.close);
    return { ...stores, known: createChats(stores).known };
  };
  // The commands of the previous version, word for word.
  const before = () => {
    const db = new DatabaseSync(path);
    close.push(() => db.close());
    db.exec(`
    CREATE TABLE IF NOT EXISTS chats (
      projectId TEXT PRIMARY KEY, id TEXT NOT NULL, orchestrator TEXT NOT NULL,
      agentId TEXT
    ) STRICT;
  `);
    return {
      list: () =>
        db
          .prepare("SELECT * FROM chats")
          .all()
          .map((row) => ({ ...row })),
      save: ({ projectId, id, orchestrator, agentId }: SavedChat) =>
        db
          .prepare("INSERT OR REPLACE INTO chats VALUES (?,?,?,?)")
          .run(projectId, id, orchestrator, agentId),
      remove: (projectId: string) =>
        db.prepare("DELETE FROM chats WHERE projectId=?").run(projectId),
    };
  };
  return { now, before };
}

const agents = (chats: { agentId?: string | null }[]) =>
  chats.map((c) => c.agentId);

const asBefore = ({ botId: _, ...chat }: SavedChat) => chat;

// The record of a start, which has the teammate and the agent.
function start(
  stores: Pick<ReturnType<typeof openStores>, "projects">,
  { id, projectId }: SavedChat,
  botId: string,
  agentId: string,
) {
  if (!stores.projects.all().length)
    stores.projects.save(
      withServices({
        ...{ id: projectId, name: "App", repository: "example/app" },
        ...{ sourceId: "/app", workspaceId: "/app", workspaceName: "Base" },
        tasks: { tracker: "github" },
      }),
    );
  stores.projects.reserve(
    {
      ...{ requestId: id, projectId, botId, agentId, profile: "project-chat" },
      ...{ orchestrator: "paseo", provider: "codex", worktreeId: "/app" },
      ...{ status: "started", createdAt: new Date().toISOString() },
    },
    "",
  );
}

test("The conversations of the previous version are still there, with their teammate", (t) => {
  const { now, before } = world(t);
  const linked = saved("linked", { projectId: crypto.randomUUID() });
  const started = saved("", { agentId: null });
  const old = before();
  old.save(linked);
  old.save(started);
  const botId = crypto.randomUUID();
  start(now(), started, botId, "started");
  assert.deepEqual(now().known(), [
    { ...linked, botId: undefined },
    { ...started, botId, agentId: "started" },
  ]);
});

test("The previous version still reads and changes one conversation of each project", (t) => {
  const { now, before } = world(t);
  const [one, two] = ["one", "two"].map((agentId) =>
    saved(agentId, { botId: crypto.randomUUID() }),
  );
  const other = saved("other", { projectId: crypto.randomUUID() });
  const { chats } = now();
  for (const chat of [one, two, other]) chats.save(chat);
  const old = before();
  assert.deepEqual(old.list(), [asBefore(one), asBefore(other)]);
  // It writes the same one again after a start that failed.
  old.save(one);
  assert.deepEqual(
    now()
      .known()
      .map((c) => [c.agentId, c.botId]),
    [
      ["other", undefined],
      ["one", one.botId],
      ["two", two.botId],
    ],
  );
  const next = saved("next");
  old.save(next);
  assert.deepEqual(old.list(), [asBefore(other), asBefore(next)]);
  assert.deepEqual(agents(now().known()), ["other", "next", "two"]);
});

test("Another conversation takes the place of one that is removed", (t) => {
  const { now, before } = world(t);
  const [one, two, three] = ["one", "two", "three"].map((agentId) =>
    saved(agentId, { botId: crypto.randomUUID() }),
  );
  const { chats } = now();
  for (const chat of [one, two, three]) chats.save(chat);
  const old = before();
  chats.remove(three.id);
  assert.deepEqual(old.list(), [asBefore(one)]);
  chats.save(three);
  chats.remove(one.id);
  assert.deepEqual(old.list(), [asBefore(two)]);
  assert.deepEqual(chats.list(), [two, three]);
  // The previous version removes one too, and does not know the other one.
  old.remove(projectId);
  assert.deepEqual(old.list(), []);
  assert.deepEqual(now().chats.list(), [three]);
  assert.deepEqual(old.list(), [asBefore(three)]);
});

test("A conversation that replaces another one takes its place", (t) => {
  const { now, before } = world(t);
  const { chats } = now();
  const [one, two] = [saved("one"), saved("two", { botId: projectId })];
  chats.save(one);
  chats.save(two);
  const first = saved("first");
  chats.save(first, one.id);
  assert.deepEqual(before().list(), [asBefore(first)]);
  const second = saved("second", { botId: projectId });
  chats.save(second, two.id);
  assert.deepEqual(chats.list(), [first, second]);
});

test("What the owner chose in the previous version wins, without two in one place", (t) => {
  const botId = crypto.randomUUID();
  const elsewhere = { projectId: crypto.randomUUID() };
  for (const [what, others, chosen, left] of [
    ["the same teammate", [saved("a", { botId })], "start", ["new"]],
    ["no teammate", [saved("a")], "link", ["new"]],
    ["the same agent", [saved("new", { botId })], "link", ["new"]],
    [
      "the same agent in another project",
      [saved("b", elsewhere), saved("new", { ...elsewhere, botId })],
      "link",
      ["b", "new"],
    ],
    ["nothing in common", [saved("a", { botId })], "link", ["new", "a"]],
  ] as const) {
    const { now, before } = world(t);
    const stores = now();
    stores.chats.save(saved("first", { botId: crypto.randomUUID() }));
    for (const chat of others) stores.chats.save(chat);
    const next = saved("new", chosen === "start" ? { agentId: null } : {});
    if (chosen === "start") start(stores, next, botId, "new");
    before().save(next);
    assert.deepEqual(agents(now().known()).sort(), [...left].sort(), what);
    // The one that it chose, and not the other one with the same agent.
    assert.ok(
      now()
        .known()
        .some((c) => c.id === next.id),
      what,
    );
  }
});
