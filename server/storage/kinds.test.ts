import "../../testing/setup.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { folder } from "../../testing/folder.ts";
import { mergedBots } from "../../shared/bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type KindId } from "../../shared/schema/kinds.ts";
import { workflow, type Workflow } from "../../shared/schema/workflows.ts";
import { studio } from "../designs.fixture.ts";
import { after, leadBot, leadWorld, step } from "../roadmaps.fixture.ts";
import { answer, back, checking, healer } from "../final.fixture.ts";
import { automatic, uuid, world, unfilled } from "../workflows.fixture.ts";
import { backUp, outgrown, releaseCopy, restore } from "./backups.ts";
import { openBots } from "./bots.ts";
import { formatOf } from "./format.ts";

const sourceId = "/ducky-test/app";
const settings: Bot["settings"] = {
  ...{ orchestrator: "paseo", account: "work", provider: "claude" },
  ...{ model: "opus", reasoning: "high" },
};

// A bot as it was saved before the kinds.
type Old = Omit<Bot, "job" | "kind" | "was"> & { job: string };

const old = (n: number, job: string, more: Partial<Old> = {}): Old => ({
  ...{ id: uuid(n), sourceId, name: "Bot " + n, picture: "cat", job, settings },
  ...{ instructions: "Be brief.", comments: false, ...more },
});

const read = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      format: formatOf(db),
      bots: db
        .prepare("SELECT record FROM bots ORDER BY rowid")
        .all()
        .map((r) => JSON.parse(String(r.record))),
      workflows: db
        .prepare("SELECT record FROM workflows")
        .all()
        .map((r) => JSON.parse(String(r.record))),
    };
  } finally {
    db.close();
  }
};

// The bots of a project after the update, from what an older release left.
function update(bots: Old[], before?: object) {
  const path = join(folder("kinds"), "db");
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE bots (id TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT;
    CREATE TABLE workflows (sourceId TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT;
    PRAGMA user_version = 11;
  `);
  for (const bot of bots)
    db.prepare("INSERT INTO bots VALUES (?,?)").run(
      bot.id,
      JSON.stringify(bot),
    );
  if (before)
    db.prepare("INSERT INTO workflows VALUES (?,?)").run(
      sourceId,
      JSON.stringify({ sourceId, on: true, openPR: true, ...before }),
    );
  db.close();
  const store = openBots(path);
  const list = store.list();
  store.close();
  return { path, bots: list, workflow: read(path).workflows[0] as Workflow };
}

// What each job became.
const became: Record<string, KindId> = {
  auto: "implementer",
  investigator: "implementer",
  "ci-fixer": "implementer",
  "review-fixer": "implementer",
  "conflict-fixer": "implementer",
  custom: "implementer",
  architect: "architect",
  "architecture-reviewer": "architect",
  "perf-improver": "optimizer",
  "perf-reviewer": "optimizer",
  simplifier: "simplifier",
  reviewer: "reviewer",
  tester: "tester",
  challenger: "challenger",
  "project-chat": "assistant",
  "project-lead": "chief",
};

for (const [job, kind] of Object.entries(became))
  test(`A bot with the job ${job} becomes a bot of the kind ${kind}, and keeps the rest`, () => {
    const more: Partial<Old> = {
      ...(job === "reviewer" && { comments: true }),
      ...(job === "architect" && { format: "One page." }),
      ...(job === "project-chat" && { createsIssues: true }),
    };
    const before = old(1, job, more);
    const { bots, path } = update([before]);
    const { job: _, ...rest } = before;
    assert.deepEqual(bots, [
      { ...rest, kind, ...(job === "custom" && { was: "custom" }) },
    ]);
    assert.equal(read(path).format, 14);
  });

test("Only a first name that nobody else has becomes the one of the kind", () => {
  const elsewhere = { sourceId: "/ducky-test/other" };
  const { bots } = update([
    old(1, "perf-reviewer", { name: "Performance reviewer" }),
    old(2, "perf-improver", { name: "Performance improver" }),
    old(3, "ci-fixer", { name: "CI fixer" }),
    old(4, "reviewer", { name: "implementer" }),
    old(5, "architect", { name: "Sage" }),
    // The first name of another job is a name that the owner chose.
    old(6, "tester", { name: "Investigator" }),
    old(7, "conflict-fixer", { name: "Conflict fixer", ...elsewhere }),
    old(8, "architect", { name: "Designer", deleted: true, ...elsewhere }),
  ]);
  assert.deepEqual(
    bots.map((b) => b.name),
    [
      ...["Optimizer", "Performance improver", "CI fixer", "implementer"],
      ...["Sage", "Investigator", "Implementer", "Designer"],
    ],
  );
});

test("Ducky names the bots that share a kind since the update until the owner looked", () => {
  const { bots, path } = update([
    old(1, "auto"),
    old(2, "ci-fixer", { instructions: "" }),
    old(3, "custom"),
    old(4, "reviewer"),
    old(5, "review-fixer", { deleted: true }),
    old(6, "perf-reviewer", { sourceId: "/ducky-test/other" }),
    old(7, "perf-improver"),
  ]);
  const merged = mergedBots(bots, sourceId);
  assert.deepEqual(
    merged.alike.map(({ kind, bots }) => [kind, bots.map((b) => b.was)]),
    [["implementer", ["auto", "ci-fixer", "custom"]]],
  );
  assert.deepEqual(
    merged.instructed.map((b) => b.id),
    [uuid(3)],
  );
  const store = openBots(path);
  store.keep({ question: "alike", ids: [uuid(1), uuid(2), uuid(3)] });
  const left = mergedBots(store.list(), sourceId);
  // The other question stays.
  assert.deepEqual([left.alike.length, left.instructed.length], [0, 1]);
  store.keep({ question: "instructed", ids: [uuid(3)] });
  assert.ok(store.list().every((b) => !b.was && !b.alike));
  assert.equal(store.list().length, bots.length);
  store.close();
});

test("One answer about a bot leaves the question about the bots of its kind", () => {
  const { bots, path } = update([old(1, "auto"), old(2, "custom")]);
  const store = openBots(path);
  const asked = () => {
    const { alike, instructed } = mergedBots(store.list(), sourceId);
    return [alike.length, instructed.length];
  };
  assert.deepEqual(asked(), [1, 1]);
  store.keep({ question: "instructed", ids: [uuid(2)] });
  assert.deepEqual(asked(), [1, 0]);
  // The page sends a bot without what the update left.
  const [{ was: _, alike: __, ...builder }] = bots;
  store.save([{ ...builder, name: "Builder" }]);
  assert.deepEqual(asked(), [1, 0]);
  store.save([{ ...builder, kind: "simplifier" }]);
  assert.deepEqual(asked(), [0, 0]);
  store.close();
});

test("A change of a bot that followed instructions answers only the question about it", () => {
  const { bots, path } = update([old(1, "custom"), old(2, "custom")]);
  const store = openBots(path);
  const [{ was: _, alike: __, ...first }] = bots;
  store.save([{ ...first, name: "Gardener" }]);
  const { alike, instructed } = mergedBots(store.list(), sourceId);
  assert.equal(alike.length, 1);
  assert.deepEqual(
    instructed.map((b) => b.id),
    [uuid(2)],
  );
  store.close();
});

test("Two bots that already had the same job are named once too", () => {
  const { bots } = update([old(1, "reviewer"), old(2, "reviewer")]);
  const [{ kind }] = mergedBots(bots, sourceId).alike;
  assert.equal(kind, "reviewer");
});

test("After a delete, a new bot of the same kind is no question", () => {
  const { bots, path } = update([old(1, "auto"), old(2, "ci-fixer")]);
  const store = openBots(path);
  store.remove(uuid(2));
  const { was: _, alike: __, ...made } = bots[0];
  store.save([{ ...made, id: uuid(3), name: "Quick one" }]);
  assert.deepEqual(mergedBots(store.list(), sourceId).alike, []);
  store.close();
});

test("A second bot beside one that followed instructions is no question", () => {
  const { bots } = update([old(1, "custom")]);
  const { was: _, ...made } = bots[0];
  const { alike } = mergedBots([...bots, { ...made, id: uuid(2) }], sourceId);
  assert.deepEqual(alike, []);
});

test("A workflow keeps the same bots at the same steps", () => {
  const { workflow: moved } = update(
    [
      ...[old(1, "auto"), old(2, "reviewer"), old(3, "perf-reviewer")],
      ...[old(4, "review-fixer"), old(5, "conflict-fixer")],
      ...[old(6, "project-lead"), old(7, "ci-fixer")],
    ],
    {
      review: [uuid(2), uuid(3)],
      ...{ fix: uuid(4), conflicts: uuid(5), final: uuid(6) },
    },
  );
  assert.deepEqual(workflow.parse(moved), {
    ...{ sourceId, on: true, openPR: true, review: [uuid(2), uuid(3)] },
    ...{ fix: uuid(4), conflicts: uuid(5), final: uuid(6), ci: uuid(7) },
  });
});

test("The bot that fixes CI keeps that work where nobody saved a workflow", () => {
  const { workflow: moved } = update([old(1, "auto"), old(2, "ci-fixer")]);
  assert.deepEqual(workflow.parse(moved), {
    ...{ sourceId, on: false, openPR: false, fix: "author", ci: uuid(2) },
  });
  assert.equal(update([old(1, "auto")]).workflow, undefined);
});

test("The bot that fixes CI keeps that work after a release that had no workflows", () => {
  const path = join(folder("kinds"), "db");
  const db = new DatabaseSync(path);
  db.exec(
    "CREATE TABLE bots (id TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT",
  );
  db.prepare("INSERT INTO bots VALUES (?,?)").run(
    uuid(1),
    JSON.stringify(old(1, "ci-fixer")),
  );
  db.close();
  openBots(path).close();
  assert.equal(read(path).workflows[0].ci, uuid(1));
});

test("A bot that started nothing at its step does not start there after the update", () => {
  // Each one got another job after the owner chose it for the step.
  const { workflow: moved } = update(
    [old(1, "auto"), old(2, "perf-improver"), old(3, "reviewer")],
    { review: [uuid(2), uuid(3)], fix: uuid(1), conflicts: "author" },
  );
  assert.deepEqual(workflow.parse(moved), {
    ...{ sourceId, on: true, openPR: true },
    ...{ review: [uuid(3)], conflicts: "author" },
  });
});

test("The update runs once, and leaves a copy for the older release", () => {
  const before = [old(1, "auto"), old(2, "ci-fixer")];
  const { path } = update(before);
  const copy = read(path + ".before-kinds");
  assert.deepEqual(copy.bots, before);
  assert.equal(copy.format, 11);
  const store = openBots(path);
  const changed: Bot = { ...store.list()[0], name: "Builder", was: undefined };
  store.save([changed]);
  store.close();
  const again = openBots(path);
  assert.equal(again.list()[0].name, "Builder");
  again.close();
  assert.deepEqual(read(path + ".before-kinds").bots, before);
});

test("A project without bots changes nothing", () => {
  const { path } = update([], { fix: "author" });
  assert.equal(read(path).format, 11);
  assert.ok(!existsSync(path + ".before-kinds"));
});

// Puts the bots back as they were saved before the kinds, with these jobs.
function asBefore(
  { sql }: { sql: (command: string) => unknown },
  jobs: Record<string, string>,
) {
  for (const [id, job] of Object.entries(jobs))
    sql(
      `UPDATE bots SET record=json_set(json_remove(record,'$.kind'),'$.job','${job}') WHERE id='${id}'`,
    );
  sql("PRAGMA user_version = 13");
}

const jobs = {
  ...{ [uuid(1)]: "auto", [uuid(2)]: "reviewer", [uuid(3)]: "review-fixer" },
  ...{ [uuid(4)]: "conflict-fixer", [uuid(5)]: "reviewer" },
  ...{ [uuid(6)]: "reviewer" },
};

test("A workflow and a plan that wait during the update go on with what the owner approved", async (t) => {
  const w = await world(t, { ...automatic, fix: uuid(3) });
  const request = await w.launch();
  const plan = await w.plan(uuid(70), {
    ...w.approved({ taskId: w.addTask() }),
    workflow: undefined,
  });
  const kept = () => {
    const db = new DatabaseSync(w.dbPath, { readOnly: true });
    const rows = [
      ...db.prepare("SELECT record FROM workflowRuns").all(),
      ...db.prepare("SELECT record FROM plans").all(),
    ].map((r) => String(r.record));
    db.close();
    return rows;
  };
  asBefore(w, jobs);
  const before = kept();
  assert.equal(before.length, 2);
  backUp(w.dbPath, releaseCopy("older"));
  assert.equal(outgrown(w.dbPath, "older"), false);
  await w.restart();
  assert.deepEqual(kept(), before);
  // A rollback now needs the copy that the older release left.
  assert.equal(outgrown(w.dbPath, "older"), true);
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  const { requestId } = request.workflow!.review![0];
  const started = w.state.started.find((s) => s.requestId === requestId)!;
  assert.match(started.prompt, /^Review the diff for regressions/);
  const { assignments, bots } = await w.read();
  const launch = assignments!.find((a) => a.requestId === requestId)!;
  assert.deepEqual([launch.botId, launch.profile], [uuid(2), "reviewer"]);
  assert.equal(bots!.find((b) => b.id === uuid(4))!.kind, "implementer");
  w.end(uuid(70));
  await w.observe();
  const own = w.state.started.find((s) => s.requestId === plan.requestId)!;
  assert.equal(unfilled(own.prompt), plan.prompt);
});

const roadmapsOf = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const rows = db.prepare("SELECT record FROM roadmaps").all();
  db.close();
  return rows.map((r) => String(r.record));
};

test("A plan of the Chief of Staff goes on during the update as the owner approved it", async (t) => {
  const l = await leadWorld(t);
  await l.run([step(1), step(2, { after: after("step-1") })]);
  asBefore(l.w, { ...jobs, [leadBot]: "project-lead" });
  const before = roadmapsOf(l.w.dbPath);
  await l.w.restart();
  assert.deepEqual(roadmapsOf(l.w.dbPath), before);
  await l.finish(1);
  assert.equal(await l.states(), "1 done, 2 working");
  const { steps } = JSON.parse(before[0]);
  assert.equal(
    unfilled(l.w.state.started.at(-1)!.prompt),
    steps[1].launch.prompt,
  );
});

test("A proposed step of a bot that followed instructions still follows them after the update", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  l.w.sql(
    "UPDATE roadmaps SET record=json_set(record,'$.steps[0].launch.profile','custom','$.version','earlier')",
  );
  const compare = async () => {
    l.w.pass(6);
    await l.look();
  };
  // Makes its prompt, as the older release did.
  await compare();
  l.w.sql(
    "UPDATE roadmaps SET record=json_set(record,'$.steps[0].changes',json('[]'))",
  );
  asBefore(l.w, { ...jobs, [uuid(1)]: "custom", [leadBot]: "project-lead" });
  const [before] = roadmapsOf(l.w.dbPath).map((r) => JSON.parse(r).steps[0]);
  assert.equal(before.launch.profile, "custom");
  assert.doesNotMatch(before.launch.prompt, /^Implement/);
  await l.w.restart();
  await compare();
  const { id, steps, version } = (await l.proposed())!;
  const [{ after, botId, changes, key, problem, use }] = steps;
  assert.deepEqual([use, changes, problem], ["custom", [], undefined]);
  // A change of something else keeps it too.
  const edited = await l.send({
    ...{ type: "edit", id, version, message: true },
    steps: [{ key, botId, use, after, direction: "" }],
  });
  assert.equal(edited.status, 200);
  assert.equal((await l.approve()).status, 200);
  await l.look();
  assert.equal(
    unfilled(l.w.state.started.at(-1)!.prompt),
    before.launch.prompt,
  );
});

test("A proposed step of a bot that followed instructions changes with the kind of its bot", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1)]);
  l.w.sql(
    "UPDATE roadmaps SET record=json_set(record,'$.steps[0].launch.profile','custom','$.version','earlier')",
  );
  await l.ok("bots", {
    type: "save",
    bots: [{ ...l.w.bots[0], kind: "simplifier" }],
  });
  assert.equal((await l.approve()).status, 409);
  const [shown] = (await l.proposed())!.steps;
  assert.equal(shown.use, "code-simplifier");
  assert.deepEqual(shown.changes, ["Bot 1 changed."]);
});

const newer = [
  { kind: "simplifier", use: "code-simplifier" },
  { kind: "guardian", use: "security-fixer" },
] as const;

for (const { kind, use } of newer)
  test(`After a rollback, a plan with a ${use} that the older release does not know stays out`, async (t) => {
    const l = await leadWorld(t);
    asBefore(l.w, { ...jobs, [leadBot]: "project-lead" });
    const copy = "kinds-copy.sqlite";
    backUp(l.w.dbPath, copy);
    await l.w.restart();
    await l.ok("bots", {
      type: "save",
      bots: [{ ...l.w.bots[0], kind }],
    });
    await l.run([step(1), step(2, { after: after("step-1") })]);
    assert.equal(l.started().length, 1);
    await l.w.restart(() => restore(l.w.dbPath, copy));
    await l.look();
    assert.deepEqual(roadmapsOf(l.w.dbPath), []);
    // The older release could not say what the plan started, so nothing starts by itself.
    const { assignments, plans } = await l.w.read();
    assert.ok(assignments!.every((a) => a.profile !== use));
    assert.equal(plans!.paused, true);
    assert.equal(l.started().length, 1);
  });

test("After the update, a failed CI still goes back to the bot that fixes CI", async (t) => {
  const w = await checking(t, { heal: true });
  w.sql("UPDATE workflows SET record=json_remove(record,'$.ci')");
  asBefore(w, { ...jobs, [healer]: "ci-fixer" });
  w.sql(
    `UPDATE bots SET record=json_set(json_remove(record,'$.kind'),'$.job','project-lead') WHERE json_extract(record,'$.kind')='chief'`,
  );
  await w.restart();
  const { workflows } = await w.read();
  assert.equal(workflows!.saved[0].ci, healer);
  await answer(w, { ...back, to: "ci" });
  await w.observe();
  const { assignments } = await w.read();
  const last = assignments!.find((a) => a.profile === "final-fixer")!;
  assert.equal(last.botId, healer);
});

test("A design that waits during the update keeps the copy of its bots", async (t) => {
  const s = await studio(t);
  await s.start();
  await s.observe();
  s.write("The plan.");
  s.rest();
  await s.observe();
  const all = Object.fromEntries(
    s.bots.map(({ id, kind }) => [
      id,
      { implementer: "auto", architect: "architect" }[kind as string] ??
        "reviewer",
    ]),
  );
  asBefore(s, all);
  s.sql(
    `UPDATE designs SET record=json_set(record,'$.bots',json((
      SELECT json_group_array(json_set(json_remove(value,'$.kind'),'$.job','auto'))
      FROM json_each(record,'$.bots'))))`,
  );
  await s.restart();
  await s.observe();
  assert.equal((await s.shown())[0].state.kind, "review");
  assert.equal((await s.approve()).status, 200);
});
