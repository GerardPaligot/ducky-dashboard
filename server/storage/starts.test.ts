import "../../testing/setup.ts";
import {
  approvedPart,
  automatic,
  byHand,
  lead,
  review,
  thread,
  uuid,
  world,
  type World,
  reasonOf,
} from "../workflows.fixture.ts";
import {
  answer,
  ask,
  checkers,
  checking,
  lastState,
  merge,
  pushes,
  setMerger,
  verdictOf,
  written,
} from "../final.fixture.ts";
import {
  answer as answerBlocked,
  looking,
  planned,
  setAnswerer,
} from "../unblock.fixture.ts";
import assert from "node:assert/strict";
import {
  closeSync,
  copyFileSync,
  openSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { answererOf } from "../../shared/blocked.ts";
import { teamId } from "../../shared/schema/team.ts";
import { talkPath } from "../../shared/talks.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { author } from "../../shared/schema/workflows.ts";
import { approverOf } from "../../shared/workflows-deciders.ts";
import { backUp, restore } from "./backups.ts";
import { formatOf } from "./format.ts";
import { openStores } from "./index.ts";

const copy = "copy.sqlite";

// The author does every step but the review.
const byAuthor = { openPR: true, conflicts: author };

// What a failed update does: Ducky stops, and goes back to the copy from before it.
const goBack = (w: World, before = () => {}) =>
  w.restart(() => {
    before();
    restore(w.dbPath, copy);
  });

const pause = (w: World, paused: boolean) =>
  w.post("plans", { type: "pause", paused });

const resume = async (w: World) =>
  w.post("workflows", { type: "resume", id: (await w.run()).id });

// Two checks, because a second start often comes with the second one.
async function check(w: World) {
  await w.observe();
  await w.observe();
}

// What a start leaves until its tool answers.
const unconfirmed = {
  assignments:
    "json_remove(json_set(record, '$.status', 'pending'), '$.agentId')",
  publications: "json_set(record, '$.status', 'uncertain')",
};

// What the disk holds when Ducky is killed while it writes. Nothing was saved.
function killWhileWriting(path: string) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA cache_size = 1; BEGIN; CREATE TABLE unfinished (value TEXT)");
  const add = db.prepare("INSERT INTO unfinished VALUES (?)");
  for (let i = 0; i < 100; i++) add.run("x".repeat(4000));
  db.exec("DELETE FROM workflowRuns");
  for (let i = 0; i < 100; i++) add.run("x".repeat(4000));
  for (const end of ["", "-journal"])
    copyFileSync(path + end, path + ".killed" + end);
  db.exec("ROLLBACK");
  db.close();
  for (const end of ["", "-journal"])
    copyFileSync(path + ".killed" + end, path + end);
}

test("A step that did not start before a restore starts by itself, as the switch says", async (t) => {
  const w = await world(t, byAuthor);
  w.write(await w.launch());
  backUp(w.dbPath, copy);
  await pause(w, true);
  await goBack(w);
  await check(w);
  const { plans } = await w.read();
  assert.deepEqual([plans!.paused, plans!.reason], [true, undefined]);
  assert.equal(w.state.sent.length, 0);

  backUp(w.dbPath, copy);
  await pause(w, false);
  await goBack(w, () => killWhileWriting(w.dbPath));
  assert.equal((await w.read()).plans!.paused, false);
  await check(w);
  assert.equal(w.state.sent.length, 1);
});

test("A step asked for since the copy is never asked for again, and the workflow goes on", async (t) => {
  for (const known of [true, false]) {
    const w = await world(t, byAuthor);
    const starts = () => [w.state.started.length, w.state.sent.length];
    // Asks for one step after the copy, then goes back.
    async function step(
      table: "assignments" | "publications",
      count: number[],
    ) {
      backUp(w.dbPath, copy);
      await w.observe();
      assert.deepEqual(starts(), count);
      await goBack(w, () => {
        if (!known)
          w.sql(
            `UPDATE ${table} SET record=${unconfirmed[table]} WHERE rowid=(SELECT max(rowid) FROM ${table})`,
          );
      });
      await check(w);
      assert.deepEqual(starts(), count);
    }
    const request = await w.launch();
    const writer = w.agent(request.requestId);
    w.write(request);
    await step("publications", [1, 1]);
    w.end(writer);
    w.openPull(request, {
      ...{
        conflicts: false,
        baseRefOid: "c".repeat(40),
        intoDefault: true,
        mine: true,
      },
    });
    w.state.listed = true;
    await step("assignments", [2, 1]);
    w.state.threads = [thread(501)];
    w.end(review(request));
    w.pass(3);
    await step("assignments", [2, 2]);
    w.end(writer);
    w.pass(3);
    await w.observe();
    const { state } = await w.run();
    assert.ok(state.kind === "ready", JSON.stringify(state));
    assert.equal(state.fixed, true);
    w.pull({ conflicts: true });
    await step("assignments", [2, 3]);
    w.pull({ conflicts: false, headRefOid: "b".repeat(40) });
    w.end(writer);
    w.pass(3);
    await w.observe();
    const after = (await w.run()).state;
    assert.ok(after.kind === "ready", JSON.stringify(after));
    assert.equal(after.solved, true);
    assert.equal((await w.read()).plans!.paused, false);
    t.mock.timers.reset();
  }
});

test("What a newer version asked for before it failed counts, whatever it added", async (t) => {
  const w = await world(t, byAuthor);
  const request = await w.launch();
  w.write(request);
  backUp(w.dbPath, copy);
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  await goBack(w, () => {
    w.sql("PRAGMA user_version = 99");
    for (const table of ["publications", "assignments"]) {
      w.sql(`ALTER TABLE ${table} ADD COLUMN later TEXT DEFAULT 'later'`);
      w.sql(`UPDATE ${table} SET record=json_set(record, '$.later', 1)`);
    }
    w.sql(
      "UPDATE workflowRuns SET record=json_set(record, '$.later', 1, '$.state.later', 1, '$.next.later', 1, '$.next.open.later', 1)",
    );
  });
  await check(w);
  assert.equal(w.state.sent.length, 1);
  w.end(w.agent(request.requestId));
  w.openPull(request, { conflicts: false });
  await w.observe();
  assert.equal(await w.at(), "waiting review");
});

test("Without the replaced database, a workflow names its steps, and Resume brings them back", async (t) => {
  const w = await world(t, byAuthor);
  const request = await w.launch();
  const writer = w.agent(request.requestId);
  w.write(request);
  backUp(w.dbPath, copy);
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  w.end(writer);
  const { dbPath } = w;
  const cases: Record<string, () => void> = {
    missing: () => rmSync(dbPath),
    damaged: () => writeFileSync(dbPath, "damaged".repeat(1000)),
    // Only the check of the whole file sees it.
    "partly damaged": () => {
      const file = openSync(dbPath, "r+");
      writeSync(file, Buffer.from([0, 0, 0, 9]), 0, 4, 36);
      closeSync(file);
    },
    "without a table": () => w.sql("DROP TABLE plansPaused"),
    "with another record": () =>
      w.sql(
        "UPDATE workflowRuns SET record=json_set(record, '$.state.kind', 'later')",
      ),
    empty() {
      rmSync(dbPath);
      openStores(dbPath).close();
    },
  };
  for (const [name, spoil] of Object.entries(cases)) {
    await goBack(w, spoil);
    await check(w);
    const { state, unsure } = await w.run();
    assert.ok(state.kind === "stopped", name);
    assert.match(state.reason, /^Ducky was restored from a copy/);
    assert.match(
      state.reason,
      /“Open the pull request”, “Review it”, “Fix the findings”, “Fix the conflicts”/,
    );
    assert.deepEqual(unsure, ["open", "review", "fix", "conflicts"], name);
    const { plans } = await w.read();
    assert.equal(plans!.paused, true, name);
    assert.match(plans!.reason!, /restored from a copy/);
    assert.equal(w.state.sent.length, 1, name);
    // So the next case cannot take this stop from the replaced database.
    assert.equal((await resume(w)).status, 200);
    await pause(w, false);
    assert.equal((await w.read()).plans!.reason, undefined);
  }

  w.pass(1);
  await w.observe();
  assert.equal((await w.run()).unsure, undefined);
  const asked = (n: number) => w.state.sent[n];
  // Each message has its own key for the report.
  assert.equal(approvedPart(asked(1).prompt), approvedPart(asked(0).prompt));
  assert.notEqual(asked(1).prompt, asked(0).prompt);
  w.end(writer);
  w.openPull(request, { conflicts: false });
  await w.observe();
  const [first] = request.workflow!.review!;
  assert.equal(w.state.started[1].requestId, first.requestId);
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(w.state.sent.length, 3);
  assert.match(asked(2).prompt, /501/);
});

for (const kind of ["reviewer", "tester"] as const)
  test(`Without the replaced database, a ${kind} that started since the copy starts once`, async (t) => {
    // Only the branch of a launch says who started an agent there.
    const w = await world(t, { ...automatic, fix: undefined }, "orca");
    w.bots.find((b) => b.id === uuid(2))!.kind = kind;
    await w.post("bots", { type: "save", bots: w.bots });
    const request = await w.launch();
    w.write(request);
    await w.observe();
    w.end(w.agent(request.requestId));
    w.openPull(request);
    backUp(w.dbPath, copy);
    await w.observe();
    assert.equal(w.state.started.length, 2);
    await goBack(w, () => rmSync(w.dbPath));
    await pause(w, false);
    await check(w);
    assert.equal(w.state.started.length, 2);
    const { state, unsure } = await w.run();
    assert.ok(state.kind === "stopped");
    assert.match(
      state.reason,
      kind === "reviewer" ? /“Review it”/ : /already started/,
    );
    assert.deepEqual(unsure, kind === "reviewer" ? ["review"] : undefined);
  });

test("Without the replaced database, a skipped reviewer is not a step to check", async (t) => {
  const w = await world(t, {
    ...{ ...automatic, review: [uuid(2), uuid(5)], fix: undefined },
  });
  const at = { sourceId: w.root, botId: uuid(5) };
  const rule = { lines: 500 };
  await w.post("workflows", { type: "rule", ...at, rule });
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await w.observe();
  assert.equal(w.state.started.length, 2);
  backUp(w.dbPath, copy);
  await goBack(w, () => rmSync(w.dbPath));
  assert.equal((await w.run()).unsure, undefined);
  assert.deepEqual((await w.read()).workflows!.rules, [{ ...at, ...rule }]);
});

test("A workflow that already stopped keeps its reason, and says what it cannot tell", async (t) => {
  const w = await world(t, byAuthor);
  const request = await w.launch();
  w.end(w.agent(request.requestId), { status: "failed" });
  await w.observe();
  const before = (await w.run()).state;
  assert.ok(before.kind === "stopped");
  backUp(w.dbPath, copy);
  // Twice, as a second failed update can do.
  for (let i = 0; i < 2; i++) {
    await goBack(w, () => rmSync(w.dbPath));
    const { state } = await w.run();
    assert.ok(state.kind === "stopped");
    assert.equal(state.at, before.at);
    assert.ok(state.reason.startsWith(before.reason + " Ducky was restored"));
    assert.equal(state.reason.match(/restored/g)!.length, 1);
    backUp(w.dbPath, copy);
  }
});

test("A plan that the owner told to wait since the copy does not ask again", async (t) => {
  const w = await world(t);
  const { requestId: id } = await w.plan("before");
  const mine = await w.launch({ ...w.approved(), workflow: undefined });
  w.end("before");
  await w.observe();
  backUp(w.dbPath, copy);
  assert.equal((await w.post("plans", { type: "wait", id })).status, 200);
  await goBack(w);
  await check(w);
  const [plan] = (await w.read()).plans!.list;
  assert.equal(plan.afterOthers, true);
  assert.equal(plan.state.kind, "waiting");
  assert.deepEqual(
    w.state.started.map((s) => s.requestId),
    [mine.requestId],
  );
});

test("What the owner stopped, before or after the copy, stays stopped", async (t) => {
  const w = await world(t, byAuthor);
  w.write(await w.launch());
  const { id } = await w.run();
  backUp(w.dbPath, copy);
  assert.equal((await w.post("workflows", { type: "stop", id })).status, 200);
  const expect = async () => {
    await check(w);
    const { dismissed, state, unsure } = await w.run(id);
    assert.ok(state.kind === "stopped");
    assert.deepEqual(
      [state.reason, dismissed, unsure],
      ["You stopped it.", true, undefined],
    );
    assert.equal(w.state.sent.length, 0);
  };
  await goBack(w);
  await expect();
  backUp(w.dbPath, copy);
  await goBack(w, () => rmSync(w.dbPath));
  await expect();
  assert.equal((await w.read()).plans!.paused, false);
});

test("A plan that started or was cancelled since the copy does not start, and its workflow goes on", async (t) => {
  const w = await world(t, { openPR: false });
  const first = await w.launch(w.approved({}, []));
  const [awaited] = w.state.agents;
  const other = { ...awaited, id: "agent-other", launchId: undefined };
  w.state.agents.push(other);
  const plan = async (n: number, id: string): Promise<ApprovedLaunch> => {
    const request = w.approved({ taskId: "example/app#" + n });
    const condition = { type: "agent", id };
    const body = { type: "create", request, condition };
    const answer = await w.post("plans", body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return request;
  };
  const started = await plan(2, awaited.id);
  const cancelled = await plan(3, other.id);
  const waiting = await plan(4, other.id);
  const ids = () => w.state.started.map((s) => s.requestId);
  const states = async () =>
    Object.fromEntries(
      (await w.read()).plans!.list.map((p) => [p.id, p.state.kind]),
    );
  backUp(w.dbPath, copy);
  w.write(first);
  w.openPull(first);
  w.pass(3);
  await w.observe();
  assert.deepEqual(ids(), [first.requestId, started.requestId]);
  await w.post("plans", { type: "cancel", id: cancelled.requestId });
  await goBack(w);
  await check(w);
  assert.deepEqual(ids(), [first.requestId, started.requestId]);
  assert.deepEqual(await states(), {
    [cancelled.requestId]: "stopped",
    [waiting.requestId]: "waiting",
  });
  // The workflow of the one that started has its steps.
  w.write(started);
  w.openPull(started);
  await w.observe();
  assert.equal(ids().at(-1), started.workflow!.review![0].requestId);
  w.end(other.id);
  w.pass(3);
  await w.observe();
  assert.equal(ids().at(-1), waiting.requestId);
  assert.deepEqual(await states(), { [cancelled.requestId]: "stopped" });
});

test("After a copy that did not start, the first database only learns what was asked for", async (t) => {
  const w = await world(t, byAuthor);
  const one = await w.launch();
  backUp(w.dbPath, copy);
  // The copy does not have this one.
  const two = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(one);
  await goBack(w);
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  await pause(w, true);
  await w.restart(() => restore(w.dbPath, "replaced.sqlite", { tried: true }));
  await check(w);
  assert.equal(w.state.sent.length, 1);
  assert.equal((await w.read()).plans!.paused, false);
  for (const { requestId } of [one, two]) {
    const { state, unsure } = await w.run(requestId);
    assert.equal(state.kind, "waiting");
    assert.equal(unsure, undefined);
  }
  w.write(two);
  await w.observe();
  assert.deepEqual(
    w.state.sent.map((s) => s.id),
    [w.agent(one.requestId), w.agent(two.requestId)],
  );
});

test("What the owner started by hand since the copy still stands for the step", async (t) => {
  // What the older release and the copy do not know must not stop the others: a use, and
  // a fix in a project that was linked since.
  function addLater(w: World) {
    const add = (id: string, project: string, profile: string) =>
      w.sql(
        `INSERT INTO assignments SELECT '${id}', ${project}, digest,
          json_remove(json_set(record, '$.requestId', '${id}', '$.projectId', ${project}, '$.profile', '${profile}'),
            '$.workflow', '$.existingAgentId') FROM assignments LIMIT 1`,
      );
    add(uuid(901), "projectId", "later");
    w.sql(
      "INSERT INTO projects SELECT 'later', 'later', taskSource, 'later', name, workspaceName, 'example/later', services FROM projects LIMIT 1",
    );
    add(uuid(902), "'later'", "review-fixer");
  }
  const w = await world(t, { ...automatic, fix: uuid(3) });
  const request = await w.reviewing();
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.state.accounts = false;
  await w.observe();
  assert.equal(await w.at(), "stopped fix");
  w.state.accounts = true;
  backUp(w.dbPath, copy);
  w.pass(1);
  const own = await byHand(w, "review-fixer");
  await goBack(w, () => addLater(w));
  assert.equal((await w.read()).plans!.paused, false);
  assert.equal((await resume(w)).status, 200);
  await check(w);
  assert.equal(await w.at(), "waiting fix");
  assert.equal(w.state.started.at(-1)!.requestId, own.requestId);
  t.mock.timers.reset();

  for (const conflicts of [uuid(4), author]) {
    const w = await world(t, { ...automatic, conflicts });
    const request = await w.reviewing({
      ...{ conflicts: false, baseRefOid: "c".repeat(40) },
      ...{ intoDefault: true, mine: true },
    });
    w.state.listed = true;
    w.end(review(request));
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "ready");
    backUp(w.dbPath, copy);
    w.pull({ conflicts: true });
    const own = await byHand(w, "conflict-fixer");
    const sent = w.state.sent.length;
    await goBack(w, () => addLater(w));
    await check(w);
    assert.equal(w.state.started.at(-1)!.requestId, own.requestId);
    assert.equal(w.state.sent.length, sent);
    assert.equal((await w.read()).plans!.paused, false);
    t.mock.timers.reset();
  }
});

test("An older copy never gets a review of the security that it cannot read", async (t) => {
  for (const [format, known] of [
    [17, false],
    [18, true],
  ] as const) {
    const w = await world(t, automatic);
    await w.reviewing();
    w.sql(`PRAGMA user_version = ${format}`);
    backUp(w.dbPath, copy);
    const [guard, own] = [
      await byHand(w, "security-reviewer"),
      await byHand(w, "reviewer"),
    ];
    await goBack(w);
    const { assignments, plans } = await w.read();
    const has = ({ requestId }: { requestId: string }) =>
      assignments!.some((a) => a.requestId === requestId);
    assert.deepEqual([has(guard), has(own)], [known, true]);
    // The others tell what started, so the planned starts go on.
    assert.equal(plans!.paused, false);
    t.mock.timers.reset();
  }
});

test("A project workflow that the owner turned off since the copy stays off", async (t) => {
  const w = await world(t, byAuthor);
  backUp(w.dbPath, copy);
  const workflow = { ...w.workflow, on: false };
  const answer = await w.post("workflows", { type: "save", workflow });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  await goBack(w);
  assert.deepEqual((await w.read()).workflows!.saved, [workflow]);
});

test("What a killed restore left does not reach the next one", async (t) => {
  const w = await world(t, byAuthor);
  backUp(w.dbPath, "other.sqlite");
  const request = await w.launch();
  backUp(w.dbPath, copy);
  await goBack(w, () => {
    const draft = w.dbPath + ".new";
    copyFileSync(join(dirname(w.dbPath), "backups", "other.sqlite"), draft);
    killWhileWriting(draft);
  });
  assert.equal((await w.run()).id, request.requestId);
});

test("A second restore keeps why Ducky paused the planned starts", async (t) => {
  const w = await world(t, byAuthor);
  w.write(await w.launch());
  backUp(w.dbPath, copy);
  const paused = async () => {
    const { paused, reason } = (await w.read()).plans!;
    return { paused, reason };
  };
  await goBack(w, () => rmSync(w.dbPath));
  const before = await paused();
  assert.match(before.reason!, /restored from a copy/);
  await goBack(w);
  assert.deepEqual(await paused(), { ...before, paused: true });
});

test("After a restore, Ducky merges what was checked only once the owner resumes it", async (t) => {
  const w = await checking(t);
  await answer(w, merge);
  backUp(w.dbPath, copy);
  await goBack(w);
  await check(w);
  assert.deepEqual(w.state.merges, []);
  assert.equal(await w.at(), "stopped final");
  assert.match(await reasonOf(w), /restored/);
  assert.equal((await resume(w)).status, 200);
  await check(w);
  assert.equal(w.state.merges.length, 1);
});

for (const [name, change] of [
  [
    "took it back",
    (w: World) =>
      w.sql(
        "UPDATE merging SET record=json_remove(json_set(record, '$.by', 'you'), '$.since')",
      ),
  ],
  ["cannot be asked", (w: World) => writeFileSync(w.dbPath, "damaged")],
] as const)
  test(`After a restore, the owner merges if the replaced database ${name}`, async (t) => {
    const w = await checking(t);
    await answer(w, merge);
    backUp(w.dbPath, copy);
    await goBack(w, () => change(w));
    await check(w);
    const [{ by, since }] = (await w.read()).workflows!.merging!;
    assert.deepEqual([by, since], ["you", undefined]);
    assert.equal(await w.at(), "ready");
    assert.match(await lastState(w), /^merge/);
    // Also for a commit that nobody checked.
    pushes(w);
    w.state.listed = true;
    await check(w);
    assert.equal(checkers(w).length, 1);
    assert.equal(await w.at(), "stopped final");
    assert.equal((await resume(w)).status, 200);
    // Without the replaced database, these are paused too.
    await pause(w, false);
    await check(w);
    assert.equal(checkers(w).length, 2);
    assert.deepEqual(w.state.merges, []);
  });

for (const [name, change, after] of [
  ["did not change", () => {}, "lead"],
  [
    "changed since the copy",
    (w: World) =>
      w.sql("UPDATE answering SET record=json_set(record, '$.by', 'you')"),
    "you",
  ],
  ["cannot be read", (w: World) => writeFileSync(w.dbPath, "damaged"), "you"],
] as const)
  test(`After a restore, who answers a blocked agent is ${after} when the choice ${name}`, async (t) => {
    const w = await checking(t);
    const request = { type: "answering", sourceId: w.root, by: "lead" };
    assert.equal((await w.post("workflows", request)).status, 200);
    backUp(w.dbPath, copy);
    await goBack(w, () => change(w));
    const [{ by }] = (await w.read()).workflows!.answering!;
    assert.equal(by, after);
  });

test("After a restore, no project gets back the answers that the owner took away since the copy", async (t) => {
  const w = await checking(t);
  await setAnswerer(w, "lead", teamId);
  const by = async () => {
    const { answering } = (await w.read()).workflows!;
    return answererOf(answering, w.root);
  };
  assert.equal(await by(), "lead");
  backUp(w.dbPath, copy);
  // Only this project does something else than My team now.
  await setAnswerer(w, "you");
  await goBack(w);
  assert.equal(await by(), "you");
  await setAnswerer(w, "team");
  assert.equal(await by(), "lead");
  backUp(w.dbPath, copy);
  await setAnswerer(w, "you", teamId);
  await goBack(w);
  assert.equal(await by(), "you");
});

test("After a restore over a database that cannot be read, the owner approves each design", async (t) => {
  const w = await checking(t);
  const approver = async () =>
    approverOf(w.root, (await w.read()) as Snapshot).by;
  assert.equal(await approver(), "lead");
  backUp(w.dbPath, copy);
  await goBack(w);
  assert.equal(await approver(), "lead");
  await goBack(w, () => writeFileSync(w.dbPath, "damaged"));
  assert.equal(await approver(), "you");
});

test("An older release gets nothing about a blocked agent that it cannot read", async (t) => {
  const l = await looking(t);
  const { w } = l;
  const file = backUp(w.dbPath, copy);
  // As an update leaves it, before anybody looked at a blocked agent.
  const older = new DatabaseSync(file);
  older.exec(`PRAGMA user_version = 16;
    DELETE FROM assignments WHERE json_extract(record, '$.profile') = 'block-checker';
    UPDATE workflowRuns SET record=json_remove(record, '$.blocks')`);
  older.close();
  await answerBlocked(w);
  await l.look();
  assert.equal(w.state.sent.length, 1);
  await goBack(w);
  let left = "";
  const db = new DatabaseSync(w.dbPath);
  for (const table of ["assignments", "workflowRuns"])
    left += JSON.stringify(db.prepare(`SELECT record FROM ${table}`).all());
  db.close();
  assert.match(left, new RegExp(l.id));
  assert.doesNotMatch(left, /block-checker|block-fixer|blocks/);
});

test("An older release gets nothing about an agent that Ducky started again", async (t) => {
  const l = await planned(t, {
    settings: { final: lead },
    prepare: (w) => setMerger(w, "lead"),
  });
  const { w } = l;
  const older = new DatabaseSync(backUp(w.dbPath, copy));
  older.exec("PRAGMA user_version = 19");
  older.close();
  w.end(l.author, { status: "failed" });
  await l.look();
  assert.equal(w.state.sent.length, 1);
  await goBack(w);
  let left = "";
  const db = new DatabaseSync(w.dbPath);
  for (const table of ["assignments", "workflowRuns"])
    left += JSON.stringify(db.prepare(`SELECT record FROM ${table}`).all());
  db.close();
  assert.match(left, new RegExp(l.id));
  assert.doesNotMatch(left, /ducky\\"|block-fixer|\\"blocks/);
});

test("The owner can ask for another check after a restore, without Resume", async (t) => {
  const w = await checking(t);
  await w.post("workflows", {
    ...{ type: "merging", sourceId: w.root, by: "you" },
  });
  await answer(w, merge);
  backUp(w.dbPath, copy);
  await goBack(w);
  await check(w);
  const { id, checks } = await w.run();
  const [{ requestId }] = checks!;
  await w.post("workflows", { type: "recheck", id, check: requestId });
  await check(w);
  assert.equal(checkers(w).length, 2);
});

test("A check that started since the copy never starts again", async (t) => {
  const w = await written(t);
  backUp(w.dbPath, copy);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  await goBack(w);
  await check(w);
  assert.equal(checkers(w).length, 1);
  // Its answer comes too late, because its key is not in the copy.
  assert.equal((await ask(w, verdictOf(w, merge))).status, 401);
});

test("A conversation that started since the copy stays the only one, and goes on", async (t) => {
  const w = await written(t);
  const { requestId: id } = w.state.talks[0];
  // As before it started.
  const older = new DatabaseSync(backUp(w.dbPath, copy));
  older.exec(`PRAGMA user_version = 20; DELETE FROM talks; DELETE FROM talkKeys;
    DELETE FROM assignments WHERE requestId = '${id}'`);
  older.close();
  await goBack(w);
  const db = new DatabaseSync(w.dbPath);
  assert.equal(formatOf(db), 21);
  db.close();
  await check(w);
  await resume(w);
  await check(w);
  assert.equal(w.state.talks.length, 1);
  assert.equal(checkers(w).length, 1);
  assert.equal(checkers(w)[0].id, w.agent(id));
  // Its first key still reads the task.
  const [, key] = /Bearer ([\w-]{43})"/.exec(w.state.talks[0].prompt)!;
  assert.equal((await ask(w, undefined, key, talkPath)).status, 200);
});

test("A copy without the project gets nothing about its conversations", async (t) => {
  const w = await written(t);
  const older = new DatabaseSync(backUp(w.dbPath, copy));
  older.exec(
    `PRAGMA foreign_keys = OFF; DELETE FROM workflowRuns; DELETE FROM talks;
      DELETE FROM assignments; DELETE FROM projects`,
  );
  older.close();
  restore(w.dbPath, copy);
  const db = new DatabaseSync(w.dbPath);
  assert.deepEqual(db.prepare("SELECT * FROM talks").all(), []);
  // The replaced database still counted for the rest.
  const { record } = db.prepare("SELECT record FROM merging").get()!;
  assert.match(String(record), /"by":"lead"/);
  db.close();
});

test("An older release gets nothing about the conversations", async (t) => {
  const w = await written(t);
  const older = new DatabaseSync(backUp(w.dbPath, copy));
  older.exec(`PRAGMA user_version = 20; DROP TABLE talks; DROP TABLE talkKeys;
    DELETE FROM assignments WHERE json_extract(record, '$.profile') = 'task-lead'`);
  older.close();
  restore(w.dbPath, copy);
  const db = new DatabaseSync(w.dbPath);
  const left = JSON.stringify(
    db.prepare("SELECT record FROM assignments").all(),
  );
  assert.equal(formatOf(db), 20);
  db.close();
  assert.match(left, new RegExp(w.request.requestId));
  assert.doesNotMatch(left, /task-lead/);
});
