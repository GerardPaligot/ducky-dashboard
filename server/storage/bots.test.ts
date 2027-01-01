import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { checkout } from "../fixture.ts";
import { enable } from "../prepared.fixture.ts";
import { fakeServices, usualTools } from "../services.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { kinds } from "../../shared/schema/kinds.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { once } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { suggestedFor } from "../../shared/bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { createDucky } from "../server.ts";
import { databaseFormat } from "./backups.ts";

const other = "/ducky-test/other";
const settings: Bot["settings"] = {
  orchestrator: "paseo",
  account: "claude-personal",
  provider: "claude",
  model: "opus",
  reasoning: "high",
};
const reviewer = (more: Partial<Bot> = {}): Bot => ({
  id: crypto.randomUUID(),
  sourceId: checkout,
  name: "Reviewer",
  picture: "cat",
  kind: "reviewer",
  settings,
  instructions: "Look at the tests first.",
  comments: true,
  ...more,
});

async function start(t: TestContext, dbPath: string) {
  const { local } = createDucky({
    ...fakeServices,
    dbPath,
    orchestrators: [
      {
        id: "paseo",
        glance: async () => [],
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
        tools: usualTools,
        accounts: async () => [],
        models: async () => [],
        createWorkspace: () => Promise.reject(),
        launch: () => Promise.reject(),
        launchIn: () => Promise.reject(),
        send: () => Promise.reject(),
        rename: () => Promise.reject(),
        answer: () => Promise.reject(),
        completed: () => Promise.reject(),
        worktrees: async () => [],
        removeWorktree: () => Promise.reject(),
      },
    ],
    readSources: async () => ({ tasks: [], prs: [], errors: {} }),
  });
  t.after(() => local.close());
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  const address = local.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const snapshot = async (): Promise<Snapshot> =>
    (await fetch(base + "/api/snapshot")).json();
  const { csrf } = await snapshot();
  const post = async (path: string, body: unknown) => {
    const reply = await fetch(base + path, {
      method: "POST",
      headers: {
        origin: base,
        "content-type": "application/json",
        "x-ducky-token": csrf!,
      },
      body: JSON.stringify(body),
    });
    return { status: reply.status, body: await reply.json() };
  };
  return {
    snapshot,
    send: (body: unknown) => post("/api/bots", body),
    save: async (...bots: unknown[]) =>
      (await post("/api/bots", { type: "save", bots })).status,
    remove: async (id: string) =>
      (await post("/api/bots", { type: "delete", id })).status,
    bots: async () => (await snapshot()).bots,
    stop: () => new Promise((resolve) => local.close(resolve)),
  };
}

const newDatabase = () => join(folder("bots"), "db");

test("A bot reaches every page, changes and lasts after a restart", async (t) => {
  const dbPath = newDatabase();
  let ducky = await start(t, dbPath);
  enable(dbPath, checkout, other);
  assert.deepEqual(await ducky.bots(), []);
  const one = reviewer();
  const two = reviewer({
    name: "Implementer",
    kind: "implementer",
    comments: false,
  });
  assert.equal(await ducky.save(one, two), 200);
  // The answer was lost, so the page sends it again.
  assert.equal(await ducky.save(one, two), 200);
  const renamed = { ...one, name: "Critic", comments: false };
  assert.equal(await ducky.save(renamed), 200);
  await ducky.stop();
  ducky = await start(t, dbPath);
  assert.deepEqual(await ducky.bots(), [renamed, two]);
});

test("Two bots of a project cannot have the same name, and two projects can", async (t) => {
  const dbPath = newDatabase();
  const ducky = await start(t, dbPath);
  enable(dbPath, checkout, other);
  const one = reviewer();
  assert.equal(await ducky.save(one), 200);
  const answer = await ducky.send({
    type: "save",
    bots: [reviewer({ name: "Helper" }), reviewer({ name: " reviewer " })],
  });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /called reviewer/);
  // All or none.
  assert.equal((await ducky.bots())!.length, 1);
  const twins = ["Twin", "twin"].map((name) => reviewer({ name }));
  assert.equal(await ducky.save(...twins), 409);
  assert.equal(await ducky.save(reviewer({ sourceId: other })), 200);
  // Its own name is free again once it is deleted.
  assert.equal(await ducky.remove(one.id), 200);
  assert.equal(await ducky.save(reviewer()), 200);
});

test("A deleted bot keeps its name and picture, and cannot come back", async (t) => {
  const dbPath = newDatabase();
  const ducky = await start(t, dbPath);
  enable(dbPath, checkout);
  const one = reviewer();
  await ducky.save(one);
  assert.equal(await ducky.remove(one.id), 200);
  assert.equal(await ducky.remove(one.id), 200);
  const [left] = (await ducky.bots())!;
  assert.deepEqual(left, { ...one, instructions: "", deleted: true });
  assert.equal(await ducky.save(one), 409);
});

test("A bot of each other review can post its findings", async (t) => {
  const dbPath = newDatabase();
  const ducky = await start(t, dbPath);
  enable(dbPath, checkout);
  const measuring = reviewer({
    ...{ name: "Performance reviewer", picture: "shrimp" },
    kind: "optimizer",
  });
  const simplifying = reviewer({
    ...{ name: "Simplifier", picture: "worm", kind: "simplifier" },
  });
  assert.equal(await ducky.save(measuring), 200);
  assert.equal(await ducky.save(simplifying), 200);
  assert.deepEqual(await ducky.bots(), [measuring, simplifying]);
});

test("A saved bot asks for the copy of a release that knows no kinds", async (t) => {
  const dbPath = newDatabase();
  const ducky = await start(t, dbPath);
  enable(dbPath, checkout);
  const before = databaseFormat(dbPath);
  // Nothing is saved, so nothing changes.
  const twins = ["Twin", "twin"].map((name) => reviewer({ name }));
  assert.equal(await ducky.save(...twins), 409);
  assert.equal(databaseFormat(dbPath), before);
  const one = reviewer();
  assert.equal(await ducky.save(one), 200);
  const after = databaseFormat(dbPath);
  assert.match(after, /"user_version":14/);
  assert.equal(await ducky.remove(one.id), 200);
  assert.equal(databaseFormat(dbPath), after);
});

test("Only a Guardian asks for the copy of a release that knows no use about security", async (t) => {
  const dbPath = newDatabase();
  const ducky = await start(t, dbPath);
  enable(dbPath, checkout);
  const others = kinds
    .filter(
      ({ id }) => !["guardian", "designer", "gardener", "own-job"].includes(id),
    )
    .map(({ id, name }) => reviewer({ name, kind: id, comments: false }));
  assert.equal(await ducky.save(...others), 200);
  assert.match(databaseFormat(dbPath), /"user_version":14/);
  const one = reviewer({ name: "Guardian", kind: "guardian" });
  assert.equal(await ducky.save(one), 200);
  assert.match(databaseFormat(dbPath), /"user_version":18/);
  assert.deepEqual((await ducky.bots())!.at(-1), one);
});

test("A Designer asks for the copy of a release that does not know it", async (t) => {
  const dbPath = newDatabase();
  const ducky = await start(t, dbPath);
  enable(dbPath, checkout);
  const one = reviewer({ name: "Designer", kind: "designer" });
  assert.equal(await ducky.save(one), 200);
  assert.match(databaseFormat(dbPath), /"user_version":26/);
  assert.deepEqual((await ducky.bots())!.at(-1), one);
});

test("A bot that Ducky must not keep is refused", async (t) => {
  const dbPath = newDatabase();
  const ducky = await start(t, dbPath);
  assert.equal(await ducky.save(reviewer()), 403);
  enable(dbPath, checkout);
  const { model: _, ...withoutModel } = settings;
  const { account: __, ...withoutAccount } = settings;
  for (const wrong of [
    { name: "  " },
    { name: "Two\nlines" },
    { name: "a".repeat(61) },
    { picture: "https://example.com/me.png" },
    { kind: "other" },
    // As a page sends it that is open since before the update.
    { job: "reviewer" },
    { kind: undefined, job: "reviewer" },
    // Only Ducky says what it did before.
    { was: "reviewer" },
    // Only a kind that reviews posts comments.
    { kind: "implementer" },
    { kind: "challenger" },
    { kind: "assistant" },
    // Only the one that talks about the project creates issues.
    { createsIssues: true },
    { instructions: "a".repeat(4097) },
    { settings: withoutModel },
    { settings: withoutAccount },
    { settings: { ...settings, account: "work@example.com" } },
    { deleted: true },
  ])
    assert.equal(
      await ducky.save({ ...reviewer(), ...wrong }),
      400,
      JSON.stringify(wrong),
    );
  assert.equal(await ducky.save(), 400);
  assert.deepEqual(await ducky.bots(), []);
});

test("The saved configurations of an older version become what new bots start with", async (t) => {
  const dbPath = newDatabase();
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE configurations (
    sourceId TEXT NOT NULL, side TEXT NOT NULL, profile TEXT NOT NULL,
    settings TEXT NOT NULL, PRIMARY KEY (sourceId, side, profile)
  ) STRICT`);
  const saved = (account: string) => ({ ...settings, account });
  const add = (side: string, profile: string, account: string) =>
    db
      .prepare("INSERT INTO configurations VALUES (?,?,?,?)")
      .run(checkout, side, profile, JSON.stringify(saved(account)));
  add("first", "reviewer", "own");
  add("first", "all", "shared");
  add("second", "all", "rival");
  add("second", "custom", "rival-custom");
  db.close();
  // An earlier start stopped while it made the copy.
  const draft = dbPath + ".before-bots.new";
  writeFileSync(draft, "partial");

  let ducky = await start(t, dbPath);
  await ducky.stop();
  // A restart finds the same.
  ducky = await start(t, dbPath);
  enable(dbPath, checkout);
  const { suggestions, bots } = await ducky.snapshot();
  assert.deepEqual(bots, []);
  const accountOf = (use: ProfileId) =>
    suggestions!.find((s) => s.sourceId === checkout && s.use === use)?.settings
      .account;
  assert.equal(accountOf("reviewer"), "own");
  assert.equal(accountOf("auto"), "shared");
  assert.equal(accountOf("investigator"), "shared");
  // Only a comparison used the second side. Its rows stay for an older version.
  assert.equal(accountOf("custom"), "shared");
  assert.equal(accountOf("docs-writer"), undefined);
  const stored = new DatabaseSync(dbPath);
  const second = stored
    .prepare("SELECT job,settings FROM botSuggestions WHERE side='second'")
    .all()
    .map((r) => [r.job, JSON.parse(String(r.settings)).account]);
  assert.deepEqual(second, [
    ["auto", "rival"],
    ["perf-improver", "rival"],
    ["custom", "rival-custom"],
  ]);
  stored.close();
  assert.equal(
    suggestedFor(suggestions, { sourceId: other, kind: "implementer" }),
    undefined,
  );
  // The older version can still be restored with its own data.
  assert.ok(existsSync(dbPath + ".before-bots"));
  assert.ok(!existsSync(draft));
  const copy = new DatabaseSync(dbPath + ".before-bots");
  assert.equal(copy.prepare("SELECT * FROM configurations").all().length, 4);
  copy.close();
});
