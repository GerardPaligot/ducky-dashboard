import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { harnessOf, skillIn } from "../../shared/harness.ts";
import { defaultFormat } from "../../shared/designs.ts";
import { launchPrompt } from "../../shared/launch.ts";
import { type Harness } from "../../shared/schema/harness.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { teamId } from "../../shared/schema/team.ts";
import { folder } from "../../testing/folder.ts";
import { mergeable } from "../final.fixture.ts";
import { withWorkbench } from "../harness.fixture.ts";
import { twoTeams, work } from "../team.fixture.ts";
import { unfilled, uuid, type World } from "../workflows.fixture.ts";
import { earlier, openHarnesses } from "./harnesses.ts";
import { openStores } from "./index.ts";

const ducky: Harness = { kind: "ducky" };
const workbench: Harness = {
  kind: "custom",
  plugins: { claude: "workbench" },
  uses: { build: { skill: "build" } },
};

// The previous version has no such table, and its bots start with the plugin of then.
async function asBefore(w: World) {
  await withWorkbench(w, earlier);
  w.sql("DELETE FROM harnesses");
  w.sql(
    "INSERT INTO harnesses VALUES (?,?)",
    teamId,
    JSON.stringify({ place: teamId, harness: earlier }),
  );
}
const forget = (path: string) => {
  const db = new DatabaseSync(path);
  db.exec("DROP TABLE harnesses");
  db.close();
};

// My team, another team, a project in each, and a project without a team.
async function before(t: TestContext) {
  const { w, other } = await twoTeams(t);
  await asBefore(w);
  const alone = (await w.addProject()).sourceId;
  return { w, other, alone };
}

// Every table with its rows, and the format.
function contentOf(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = db
      .prepare("SELECT name, sql FROM sqlite_master ORDER BY name")
      .all()
      .filter(({ name }) => !String(name).includes("harnesses"));
    return {
      format: db.prepare("PRAGMA user_version").get(),
      tables,
      rows: tables
        .filter(({ sql }) => String(sql).startsWith("CREATE TABLE"))
        .map(({ name }) => db.prepare(`SELECT * FROM "${name}"`).all()),
    };
  } finally {
    db.close();
  }
}

const uses: ProfileId[] = ["auto", "architect", "challenger", "perf-improver"];

// The first messages of each use, for each tool.
async function promptsOf(w: World, places: string[]) {
  const now = await w.read();
  return places.flatMap((sourceId) =>
    uses.flatMap((profile) =>
      (["claude", "codex"] as const).map((provider) => {
        const projectId = now.projects!.find(
          (p) => p.sourceId === sourceId,
        )!.id;
        const design =
          profile === "architect"
            ? { kind: "write" as const, format: defaultFormat }
            : undefined;
        const { workflow: _, ...request } = w.approved();
        return launchPrompt(
          { ...request, projectId, profile, provider, design },
          now,
        );
      }),
    ),
  );
}

test("An update keeps each prompt, a planned agent and a workflow in progress", async (t) => {
  const { w, other, alone } = await before(t);
  const places = [w.root, other, alone];
  const prompts = await promptsOf(w, places);
  assert.ok(prompts.every((prompt) => skillIn(prompt)?.startsWith("dstack:")));

  const running = await w.launch();
  const planned = await w.plan("before", {
    ...w.approved({ taskId: w.addTask() }),
    workflow: undefined,
  });
  await w.restart(() => forget(w.dbPath));
  assert.deepEqual(await promptsOf(w, places), prompts);
  const { harnesses, workflows } = await w.read();
  assert.deepEqual(
    harnesses!.map(({ place }) => place).toSorted(),
    // A project that follows a team has the one of its team.
    [teamId, work, alone].toSorted(),
  );
  assert.ok(harnesses!.every(({ harness }) => harness.kind === "custom"));
  assert.equal(workflows!.runs[0].state.kind, "waiting");

  w.write(running);
  await w.observe();
  if (running.workflow!.open) w.end(w.agent(running.requestId));
  w.openPull(running, mergeable);
  await w.observe();
  w.pass(1);
  await w.observe();
  const [reviewer] = running.workflow!.review!;
  assert.ok(
    w.state.started.some(({ requestId }) => requestId === reviewer.requestId),
  );
  // It has a place of its own.
  await w.limit({ type: "project", sourceId: w.root, running: 9 });
  w.end("before");
  w.pass(1);
  await w.observe();
  const started = w.state.started.find(
    ({ requestId }) => requestId === planned.requestId,
  );
  assert.equal(unfilled(started!.prompt), planned.prompt);
  assert.equal(skillIn(started!.prompt), "dstack:auto");
});

test("Another start or another update never replaces the choice of the owner", async (t) => {
  const { w } = await before(t);
  await w.restart(() => forget(w.dbPath));
  const { harnesses } = await w.read();
  await w.restart();
  assert.deepEqual((await w.read()).harnesses, harnesses);
  const chosen = { place: w.root, harness: ducky };
  assert.equal((await w.post("harness", chosen)).status, 200);
  // The older release does not know the table, so it stays.
  await w.restart();
  const now = (await w.read()).harnesses!;
  assert.deepEqual(now.at(-1), chosen);
  assert.equal(now.length, harnesses!.length + 1);
  // Also when none is left.
  w.sql("DELETE FROM harnesses");
  await w.restart();
  assert.deepEqual((await w.read()).harnesses, []);
});

test("The previous version reads all that it wrote", async (t) => {
  const { w } = await before(t);
  await w.launch();
  await w.restart(() => {
    forget(w.dbPath);
    const then = contentOf(w.dbPath);
    const store = openHarnesses(w.dbPath);
    // Opening the table makes nothing.
    assert.deepEqual(store.list(), []);
    assert.equal(tableIn(w.dbPath), false);
    store.adopt();
    assert.ok(store.list().length > 1);
    store.close();
    assert.deepEqual(contentOf(w.dbPath), then);
  });
});

const tableIn = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return !!db
      .prepare("SELECT 1 FROM sqlite_master WHERE name='harnesses'")
      .get();
  } finally {
    db.close();
  }
};

test("A new installation starts with Ducky's instructions, and stays so", () => {
  const path = join(folder("new"), "ducky.db");
  for (let n = 0; n < 2; n++) {
    const stores = openStores(path);
    assert.deepEqual(stores.harnesses.list(), []);
    // It is no update of an installation once it has bots.
    stores.bots.save([
      {
        ...{ id: uuid(1), sourceId: "example/app", name: "One" },
        ...{ picture: "duck", instructions: "" },
        ...{ kind: "implementer", comments: false },
        settings: {
          orchestrator: "paseo",
          provider: "codex",
          account: "codex",
        },
      } as unknown as Parameters<typeof stores.bots.save>[0][number],
    ]);
    stores.close();
  }
  assert.deepEqual(harnessOf("example/app", {}), ducky);
});

test("An update that fails in the middle leaves nothing, and the next one does it", (t) => {
  const path = join(folder("half"), "ducky.db");
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  // An ID that is no text ends it, after the table and the first answers.
  db.exec(`CREATE TABLE bots (id TEXT); INSERT INTO bots VALUES ('one');
    CREATE TABLE teams (id); INSERT INTO teams VALUES (NULL)`);
  const store = openHarnesses(path);
  t.after(() => store.close());
  assert.throws(() => store.adopt());
  assert.equal(tableIn(path), false);
  db.exec("UPDATE teams SET id = 'team-1'");
  store.adopt();
  assert.deepEqual(
    store.list().map(({ place }) => place),
    [teamId, "team-1"],
  );
  store.save({ place: "team-1", harness: workbench });
  store.adopt();
  assert.deepEqual(store.list().at(-1)!.harness, workbench);
});

// Every file of the code, without Git, as `scripts/private.mjs` reads them.
function* files(root: string, at = ""): Generator<string> {
  const ignored = readFileSync(join(root, ".gitignore"), "utf8")
    .split("\n")
    .map((line) => line.trim().replace(/\/$/, ""));
  const skipped = new Set([
    ...[".git", "specs", ".claude/settings.local.json", ...ignored],
  ]);
  for (const entry of readdirSync(join(root, at), { withFileTypes: true })) {
    const name = at + entry.name;
    if (skipped.has(name) || skipped.has(entry.name)) continue;
    if (entry.isDirectory()) yield* files(root, name + "/");
    else if (entry.isFile()) yield name;
  }
}

test("Only the update names the plugin that every bot started with", () => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const named = [...files(root)].filter((name) =>
    readFileSync(join(root, name)).includes("dstack"),
  );
  assert.deepEqual(named.toSorted(), [
    ...["server/storage/harnesses.test.ts", "server/storage/harnesses.ts"],
  ]);
});
