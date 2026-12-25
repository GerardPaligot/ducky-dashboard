import { checkout } from "../fixture.ts";
import { fakeServices } from "../services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDucky } from "../server.ts";

const other = "/ducky-test/other";
const settings = {
  orchestrator: "paseo",
  account: "claude-personal",
  provider: "claude",
  model: "opus",
  reasoning: "high",
};
const own = { sourceId: checkout, side: "first", profile: "investigator" };

async function start(t: TestContext, dbPath: string) {
  const { local } = createDucky({
    ...fakeServices,
    dbPath,
    orchestrators: [
      {
        id: "paseo",
        inventory: async () => ({
          projects: [checkout, other].map((root) => ({
            root,
            name: root,
            handle: root,
            git: false,
          })),
          workspaces: [],
          agents: [],
          busy: [],
        }),
        accounts: async () => [],
        models: async () => [],
        createWorkspace: () => Promise.reject(),
        launch: () => Promise.reject(),
        launchIn: () => Promise.reject(),
        send: () => Promise.reject(),
        answer: () => Promise.reject(),
        completed: () => Promise.reject(),
        worktrees: async () => [],
        removeWorktree: () => Promise.reject(),
      },
    ],
    readSources: async () => ({ tasks: [], prs: [], issues: [], errors: {} }),
  });
  t.after(() => local.close());
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  const address = local.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const snapshot = async () =>
    (await fetch(base + "/api/snapshot")).json() as Promise<{
      csrf: string;
      configurations: unknown[];
    }>;
  const { csrf } = await snapshot();
  const post = async (path: string, body: unknown) => {
    const reply = await fetch(base + path, {
      method: "POST",
      headers: {
        origin: base,
        "content-type": "application/json",
        "x-ducky-token": csrf,
      },
      body: JSON.stringify(body),
    });
    return reply.status;
  };
  return {
    save: (body: unknown) => post("/api/configurations", body),
    select: (ids: string[]) =>
      post("/api/selection", { ids, listed: [checkout, other] }),
    list: async () => (await snapshot()).configurations,
    stop: () => new Promise((resolve) => local.close(resolve)),
  };
}

const newDatabase = () =>
  join(mkdtempSync(join(tmpdir(), "ducky-configurations-")), "db");

test("A configuration reaches every page, and lasts until it is removed", async (t) => {
  const dbPath = newDatabase();
  let ducky = await start(t, dbPath);
  assert.equal(await ducky.select([checkout, other]), 200);
  assert.deepEqual(await ducky.list(), []);
  const all = { ...own, profile: "all" };
  const second = { ...own, side: "second" };
  const elsewhere = { ...own, sourceId: other };
  const plain = { orchestrator: "orca", account: "system", provider: "codex" };
  for (const key of [own, all, second, elsewhere])
    assert.equal(await ducky.save({ ...key, settings: plain }), 200);
  assert.equal(await ducky.save({ ...own, settings }), 200);

  await ducky.stop();
  ducky = await start(t, dbPath);
  // The one that was saved again is the last.
  assert.deepEqual(await ducky.list(), [
    { ...all, settings: plain },
    { ...second, settings: plain },
    { ...elsewhere, settings: plain },
    { ...own, settings },
  ]);

  assert.equal(await ducky.save({ ...own, settings: null }), 200);
  // A retry of the same request.
  assert.equal(await ducky.save({ ...own, settings: null }), 200);
  assert.equal((await ducky.list()).length, 3);
});

test("A configuration that Ducky must not keep is refused", async (t) => {
  const ducky = await start(t, newDatabase());
  assert.equal(await ducky.save({ ...own, settings }), 403);
  assert.equal(await ducky.select([checkout]), 200);
  const { model: _, ...withoutModel } = settings;
  const { account: __, ...withoutAccount } = settings;
  for (const body of [
    own,
    { ...own, settings: withoutModel },
    { ...own, settings: withoutAccount },
    { ...own, settings: { ...settings, account: "work@example.com" } },
    { ...own, settings: { ...settings, comments: true } },
    { ...own, settings, instructions: "Keep it small" },
    { ...own, profile: "other", settings },
    { ...own, side: "third", settings },
  ])
    assert.equal(await ducky.save(body), 400, JSON.stringify(body));
  assert.deepEqual(await ducky.list(), []);
  assert.equal(await ducky.save({ ...own, settings }), 200);
});

test("A database from before configurations keeps its projects", async (t) => {
  const dbPath = newDatabase();
  const before = await start(t, dbPath);
  assert.equal(await before.select([checkout]), 200);
  await before.stop();
  const db = new DatabaseSync(dbPath);
  db.exec("DROP TABLE configurations");
  db.close();
  const ducky = await start(t, dbPath);
  assert.deepEqual(await ducky.list(), []);
  assert.equal(await ducky.save({ ...own, settings }), 200);
  assert.deepEqual(await ducky.list(), [{ ...own, settings }]);
});
