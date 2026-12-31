import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { exceptDocumentation } from "../shared/rules.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type ChangedFile, type Rule } from "../shared/schema/rules.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { studio } from "./designs.fixture.ts";
import {
  answer,
  ask,
  back,
  checkers,
  lastState,
  merge,
  mergeable,
  pushes,
  question,
  setMerger,
} from "./final.fixture.ts";
import { leadWorld, step } from "./roadmaps.fixture.ts";
import {
  automatic,
  byHand,
  lead,
  noteOf,
  reasonOf,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// Bot 2 is the first reviewer of the code. Bot 5 posts on GitHub, and Bot 6 does not.
const [first, second, quiet] = [2, 5, 6].map(uuid);

const onlyCode: Rule = { files: exceptDocumentation };

const docs: ChangedFile[] = [
  { path: "docs/guide.md", status: "changed", lines: 12 },
];

const code: ChangedFile[] = [
  { path: "src/app.ts", status: "changed", lines: 12 },
];

const because = "only documentation changed";

const setRule = (
  w: { post: World["post"]; root: string },
  botId: string,
  rule?: Rule,
) => w.post("workflows", { type: "rule", sourceId: w.root, botId, rule });

async function ruled(
  t: TestContext,
  rules: Record<string, Rule> = { [second]: onlyCode },
  settings: Partial<Workflow> = {},
) {
  const w = await world(t, {
    ...{ ...automatic, review: [first, second] },
    ...settings,
  });
  for (const [bot, rule] of Object.entries(rules))
    assert.equal((await setRule(w, bot, rule)).status, 200);
  w.state.files = docs;
  return w;
}

// Until the pull request is open, just before the reviews.
async function opened(w: World, request?: ApprovedLaunch) {
  const sent = await w.launch(request);
  w.write(sent);
  await w.observe();
  w.end(w.agent(sent.requestId));
  w.openPull(sent, mergeable);
  return sent;
}

async function reviewed(w: World, request?: ApprovedLaunch) {
  const sent = await opened(w, request);
  await w.observe();
  return sent;
}

// The places of the reviewers that were started, in their order.
const started = (w: World, { workflow }: ApprovedLaunch) =>
  w.state.started
    .map((s) => workflow!.review!.findIndex((r) => r.requestId === s.requestId))
    .filter((place) => place >= 0);

const shown = async (w: World) =>
  (await w.run()).steps.flatMap(({ review, reason }) =>
    review ? [reason ? `${review}: ${reason}` : review] : [],
  );

const skippedDocs = ["working", "skipped: " + because];

const anyway = (w: World, { requestId, workflow }: ApprovedLaunch, place = 1) =>
  w.post("workflows", {
    ...{ type: "review", id: requestId },
    requestId: workflow!.review![place].requestId,
  });

async function start(w: World, request: ApprovedLaunch, place = 1) {
  const { body, status } = await anyway(w, request, place);
  assert.equal(status, 200, JSON.stringify(body));
}

// This reviewer ends, and GitHub has the time to show its comments.
async function ends(w: World, request: ApprovedLaunch, place = 0) {
  w.end(review(request, place));
  w.pass(3);
  await w.observe();
}

const stored = (w: { dbPath: string }, table: string) => {
  const db = new DatabaseSync(w.dbPath, { readOnly: true });
  const rows = db.prepare(`SELECT record FROM ${table}`).all();
  db.close();
  return rows.map((row) => JSON.parse(String(row.record)));
};

test("The limit for the changed files makes the reviews wait, and starts none too many", async (t) => {
  const w = await ruled(t);
  const request = await opened(w);
  const back = w.limited(40, "core");
  await w.observe();
  assert.deepEqual(started(w, request), []);
  assert.match(await noteOf(w), /^Ducky waits for GitHub/);
  back();
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  assert.deepEqual(await shown(w), skippedDocs);
});

test("The limit of GitHub during the start of a review makes it wait, and it then starts", async (t) => {
  const w = await ruled(t, {});
  const request = await opened(w);
  const { services } = w;
  const { readOpenPR } = services;
  let back = () => {};
  let reads = 0;
  // The first read is the one of the check.
  services.readOpenPR = async (...given) => {
    if (++reads === 1) return readOpenPR(...given);
    if (reads === 2) back = w.limited(40);
    throw Error("private");
  };
  await w.observe();
  assert.deepEqual(started(w, request), []);
  assert.equal(await w.at(), "waiting review");
  assert.match(await noteOf(w), /^Ducky waits for GitHub/);
  services.readOpenPR = readOpenPR;
  back();
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
});

test("A reviewer that the change does not need starts nothing, and the task says why", async (t) => {
  const w = await ruled(t);
  const request = await reviewed(w);
  assert.deepEqual(started(w, request), [0]);
  assert.deepEqual(await shown(w), skippedDocs);
  await ends(w, request);
  assert.equal(await w.at(), "ready");
  assert.deepEqual(started(w, request), [0]);
  assert.deepEqual(await w.news(), ["workflow-ready"]);
});

test("Only the first reviewer stays when a small change needs no other one", async (t) => {
  const w = await ruled(
    t,
    { [second]: { ...onlyCode, lines: 5 }, [quiet]: { lines: 50 } },
    { review: [first, second, quiet] },
  );
  const request = await reviewed(w);
  assert.deepEqual(started(w, request), [0]);
  assert.deepEqual(await shown(w), [
    ...skippedDocs,
    "skipped: only 12 lines changed, and it starts at 50",
  ]);
});

test("A reviewer whose conditions are true starts with the others", async (t) => {
  const w = await ruled(t, { [second]: { ...onlyCode, lines: 12 } });
  w.state.files = code;
  const request = await reviewed(w);
  assert.deepEqual(started(w, request), [0, 1]);
});

const doubts: Record<string, (w: World) => void> = {
  "cuts the list of files": (w) => (w.state.fileCount = 3001),
  "does not give the files": (w) =>
    (w.state.readingFiles = async () => {
      throw Error("private");
    }),
};

for (const [name, doubt] of Object.entries(doubts))
  test(`Every reviewer starts when GitHub ${name}`, async (t) => {
    const w = await ruled(t);
    doubt(w);
    const request = await reviewed(w);
    assert.deepEqual(started(w, request), [0, 1]);
    assert.deepEqual(await shown(w), ["working", "working"]);
  });

test("Without a rule, Ducky does not read the files", async (t) => {
  const w = await ruled(t, {});
  let reads = 0;
  w.state.readingFiles = async () => reads++;
  const request = await reviewed(w);
  assert.deepEqual(started(w, request), [0, 1]);
  assert.equal(reads, 0);
});

test("The first reviewer of the code is never skipped, also when the owner leaves one out", async (t) => {
  const w = await ruled(t);
  const refused = await setRule(w, first, onlyCode);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /^Bot 2 always reviews/);
  const request = await reviewed(w, w.approved({}, [second]));
  assert.deepEqual(started(w, request), [0]);
  assert.deepEqual(await shown(w), ["working"]);
});

test("A rule is only for a bot that reviews in a project of Ducky", async (t) => {
  const w = await ruled(t, {});
  const strange = await setRule(w, uuid(3), onlyCode);
  assert.equal(strange.status, 409);
  const other = { ...w, root: "/ducky-test/other" };
  assert.equal((await setRule(other, second, onlyCode)).status, 403);
  assert.equal((await setRule(w, second, {})).status, 400);
  assert.deepEqual((await w.read()).workflows!.rules, []);
});

test("A rule that changes does not touch a task that started", async (t) => {
  const w = await ruled(t);
  const request = await opened(w);
  await setRule(w, second);
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
});

test("A new rule does not touch a task that started", async (t) => {
  const w = await ruled(t, {});
  const request = await opened(w);
  await setRule(w, second, onlyCode);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
});

test("“Always” for one task starts every reviewer, and the project keeps its rule", async (t) => {
  const w = await ruled(t);
  const request = await opened(w, {
    ...w.approved(),
    always: [second],
  } as ApprovedLaunch);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  assert.equal((await w.read()).workflows!.rules!.length, 1);
  const wrong = { ...w.approved(), always: "all" };
  assert.equal((await w.post("launch", wrong)).status, 400);
});

test("A plan keeps “Always” until it starts, and takes the rules of that moment", async (t) => {
  const w = await ruled(
    t,
    { [second]: onlyCode, [quiet]: onlyCode },
    {
      review: [first, second, quiet],
    },
  );
  await w.limit({ type: "mac", running: "none" });
  const plan = await w.plan("before", w.approved(), [second]);
  assert.deepEqual((await w.read()).plans!.list[0].always, [second]);
  await setRule(w, quiet);
  await setRule(w, quiet, { lines: 100 });
  w.end("before");
  await w.observe();
  w.write(plan);
  await w.observe();
  w.end(w.agent(plan.requestId));
  w.openPull(plan, mergeable);
  await w.observe();
  assert.deepEqual(started(w, plan), [0, 1]);
  assert.match((await shown(w))[2], /starts at 100$/);
});

test("The owner approves a plan with the conditions of its reviewers, and it keeps them", async (t) => {
  const l = await leadWorld(t, {
    ...{ ...automatic, review: [first, second, quiet] },
  });
  const { w } = l;
  await setRule(w, second, onlyCode);
  assert.equal((await l.propose([step(1), step(2)])).status, 200);
  const before = (await l.proposed())!;
  const known = { sourceId: w.root, botId: second };
  assert.deepEqual(before.steps[0].rules, [{ ...known, ...onlyCode }]);
  // The card showed another condition.
  await setRule(w, second, { lines: 100 });
  assert.equal((await l.approve()).status, 409);
  const now = (await l.proposed())!;
  assert.notEqual(now.version, before.version);
  assert.deepEqual(now.steps[0].rules, [{ ...known, lines: 100 }]);
  assert.deepEqual(now.steps[0].changes, [
    "The conditions of its reviewers changed.",
  ]);
  await w.limit({ type: "mac", running: 1 });
  assert.equal((await l.approve()).status, 200);
  await l.look();
  // The second step starts after the owner changed the project.
  await setRule(w, second);
  await setRule(w, quiet, onlyCode);
  await w.limit({ type: "mac", running: 5 });
  await l.look();
  const runs = stored(w, "workflowRuns");
  assert.equal(runs.length, 2);
  for (const { next, rules } of runs)
    assert.deepEqual(rules, { [next.review[1].requestId]: { lines: 100 } });
});

test("A step that was approved without a condition starts every reviewer", async (t) => {
  const l = await leadWorld(t, { ...automatic, review: [first, second] });
  await l.w.limit({ type: "mac", running: "none" });
  assert.equal((await l.propose([step(1)])).status, 200);
  assert.equal((await l.approve()).status, 200);
  await setRule(l.w, second, onlyCode);
  await l.look();
  const [run] = stored(l.w, "workflowRuns");
  assert.equal(run.rules, undefined);
});

test("A design keeps “Always” for its builder", async (t) => {
  const s = await studio(t, {
    settings: { ...automatic, review: [first, second, quiet] },
  });
  await setRule(s, second, onlyCode);
  await setRule(s, quiet, onlyCode);
  s.state.files = docs;
  const form = await s.designed({ ...s.form(), always: [second] } as never);
  assert.equal((await s.approve()).status, 200);
  const [run] = stored(s, "workflowRuns");
  const [, , last] = form.build.workflow!.review!;
  assert.deepEqual(Object.keys(run.rules), [last.requestId]);
});

test("Nothing new is in the steps of a task, and an older release still opens the database", async (t) => {
  const w = await ruled(t);
  const version = () => {
    const db = new DatabaseSync(w.dbPath, { readOnly: true });
    const { user_version } = db.prepare("PRAGMA user_version").get()!;
    db.close();
    return user_version;
  };
  const before = version();
  const request = await opened(w, {
    ...w.approved({ taskId: "example/app#3" }),
    always: [quiet],
  } as ApprovedLaunch);
  await w.observe();
  const [run] = stored(w, "workflowRuns");
  const sent = JSON.parse(JSON.stringify(request.workflow));
  assert.deepEqual(run.next, sent);
  assert.equal(version(), before);
});

test("A new commit before the first start is looked at again", async (t) => {
  const w = await ruled(t);
  await w.limit({ type: "mac", running: 1 });
  const other = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(other);
  await w.observe();
  const request = await reviewed(w);
  assert.deepEqual(started(w, request), []);
  assert.deepEqual(await shown(w), ["waiting", "skipped: " + because]);
  pushes(w);
  w.state.files = code;
  await w.limit({ type: "mac", running: 5 });
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
});

test("A commit that comes while Ducky reads the files is looked at one check later", async (t) => {
  const w = await ruled(t);
  const request = await opened(w);
  w.state.readingFiles = async () => {
    w.state.readingFiles = undefined;
    pushes(w);
  };
  await w.observe();
  assert.deepEqual(started(w, request), []);
  assert.match(await noteOf(w), /^The pull request changed/);
  w.state.files = code;
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
});

test("A new commit during the reviews stops the workflow, as without a rule", async (t) => {
  const w = await ruled(t);
  await reviewed(w);
  pushes(w);
  await w.observe();
  assert.match(await reasonOf(w), /^The pull request has new commits/);
  assert.deepEqual(await shown(w), skippedDocs);
});

test("A restart between the decision and the start does not ask GitHub again", async (t) => {
  const w = await ruled(t);
  await w.limit({ type: "mac", running: 1 });
  const other = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(other);
  await w.observe();
  const request = await reviewed(w);
  await w.restart();
  w.state.files = code;
  await w.limit({ type: "mac", running: 5 });
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
});

test("A skipped reviewer keeps no place for itself", async (t) => {
  const w = await ruled(t);
  await w.limit({ type: "mac", running: 1 });
  const other = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(other);
  await w.observe();
  const request = await reviewed(w);
  const waiting = async () => {
    const { state } = await w.run();
    return state.kind === "waiting" && !!state.queue;
  };
  assert.equal(await waiting(), true);
  await w.limit({ type: "mac", running: 5 });
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  assert.equal(await waiting(), false);
});

test("“Start it anyway” during the reviews starts it with them, once", async (t) => {
  const w = await ruled(t);
  const request = await reviewed(w);
  await start(w, request);
  assert.deepEqual(await shown(w), ["working", "waiting"]);
  const again = await anyway(w, request);
  assert.equal(again.status, 409);
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  await ends(w, request);
  assert.equal(await w.at(), "waiting review");
  w.state.threads = [thread(501)];
  await ends(w, request, 1);
  assert.equal(await w.at(), "waiting fix");
});

test("A reviewer that the owner starts anyway does not wait for its account", async (t) => {
  const w = await ruled(t);
  const at = new Date().toISOString();
  const windows = [{ kind: "week" as const, used: 99 }];
  const full = { provider: "codex" as const, account: "codex", at, windows };
  w.state.quotas.paseo = [full];
  w.pass(1);
  const request = await reviewed(w);
  assert.deepEqual(await shown(w), ["waiting", "skipped: " + because]);
  await start(w, request);
  await w.observe();
  assert.deepEqual(started(w, request), [1]);
  assert.deepEqual(await shown(w), ["waiting", "working"]);
});

test("“Start it anyway” before the first start holds for the next commit too", async (t) => {
  const w = await ruled(t);
  await w.limit({ type: "mac", running: 1 });
  const other = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(other);
  await w.observe();
  const request = await reviewed(w);
  await start(w, request);
  pushes(w);
  await w.limit({ type: "mac", running: 5 });
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
});

test("A reviewer that starts after the others ended sends its findings to the author", async (t) => {
  const w = await ruled(t);
  const request = await reviewed(w);
  await ends(w, request);
  assert.equal(await w.at(), "ready");
  // Long after, and on the commit that the pull request has then.
  w.pass(20 * 24 * 60);
  pushes(w);
  await start(w, request);
  assert.equal(await w.at(), "waiting review");
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  const { prompt } = w.state.started.at(-1)!;
  assert.ok(prompt.includes(w.state.pull!.headRefOid!));
  assert.deepEqual(await shown(w), ["done", "working"]);
  w.state.threads = [thread(501)];
  await ends(w, request, 1);
  assert.equal(await w.at(), "waiting fix");
  assert.match(w.state.sent.at(-1)!.prompt, /501/);
  w.end(w.agent(request.requestId));
  w.state.threads[0].resolved = true;
  w.pass(3);
  await w.observe();
  const { state } = await w.run();
  assert.ok(state.kind === "ready" && state.fixed && state.open === 0);
});

// The first reviewer had a finding, and its fix ended.
async function fixed(t: TestContext, settings: Partial<Workflow> = {}) {
  const w = await ruled(t, undefined, settings);
  const request = await reviewed(w);
  w.state.threads = [thread(501)];
  await ends(w, request);
  assert.equal(await w.at(), "waiting fix");
  return { w, request };
}

const fixState = async (w: World) =>
  (await w.run()).steps.find((s) => s.id === "fix")!.earlier;

test("After a fix, a late reviewer only says how many findings stay open", async (t) => {
  const { w, request } = await fixed(t);
  const sent = w.state.sent.length;
  await start(w, request);
  await w.observe();
  // The author still works on the branch.
  assert.deepEqual(started(w, request), [0]);
  assert.match(
    await noteOf(w),
    /^The agent that fixes the findings is working/,
  );
  assert.equal(await fixState(w), "now");
  w.end(w.agent(request.requestId));
  w.state.threads[0].resolved = true;
  pushes(w);
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  w.pass(3);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  assert.equal(await fixState(w), "done");
  w.state.threads.push(thread(502));
  await ends(w, request, 1);
  const { result, state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.deepEqual([state.open, state.fixed], [1, true]);
  assert.deepEqual([result!.open, result!.fixed], [1, true]);
  assert.equal(w.state.sent.length, sent);
  assert.equal(await fixState(w), undefined);
});

test("A new commit during a late review stops the workflow, and Resume takes the review of the owner", async (t) => {
  const { w, request } = await fixed(t);
  w.end(w.agent(request.requestId));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
  await start(w, request);
  await w.observe();
  pushes(w);
  await w.observe();
  assert.match(await reasonOf(w), /^The pull request has new commits/);
  assert.equal((await anyway(w, request)).status, 409);
  w.pass(1);
  const own = await byHand(w, "reviewer");
  await w.post("workflows", { type: "resume", id: request.requestId });
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  w.end(w.agent(own.requestId));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
});

test("After Resume, a late reviewer starts although the owner did a review before", async (t) => {
  const w = await ruled(t);
  const request = await reviewed(w);
  w.end(review(request), { status: "failed" });
  await w.observe();
  w.pass(1);
  const own = await byHand(w, "reviewer");
  await w.post("workflows", { type: "resume", id: request.requestId });
  await w.observe();
  await start(w, request);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  assert.equal(await w.at(), "waiting review");
  w.end(w.agent(own.requestId));
  await ends(w, request, 1);
  assert.equal(await w.at(), "ready");
});

test("A reviewer that the owner started anyway stays when the owner replaces the one that failed", async (t) => {
  const w = await ruled(t);
  const request = await reviewed(w);
  await start(w, request);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  w.end(review(request), { status: "failed" });
  await w.observe();
  w.pass(1);
  const own = await byHand(w, "reviewer");
  await w.post("workflows", { type: "resume", id: request.requestId });
  w.end(w.agent(own.requestId));
  w.state.threads = [thread(501)];
  w.pass(3);
  await w.observe();
  // The second reviewer still works, so the author gets nothing yet.
  assert.equal(await w.at(), "waiting review");
  w.state.threads.push(thread(502));
  await ends(w, request, 1);
  assert.equal(await w.at(), "waiting fix");
  assert.match(w.state.sent.at(-1)!.prompt, /502/);
});

test("After the review of the owner ended the workflow, a late reviewer still starts", async (t) => {
  const w = await ruled(t);
  const request = await reviewed(w);
  w.end(review(request), { status: "failed" });
  await w.observe();
  w.pass(1);
  const own = await byHand(w, "reviewer");
  await w.post("workflows", { type: "resume", id: request.requestId });
  w.end(w.agent(own.requestId));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
  await start(w, request);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  await ends(w, request, 1);
  assert.equal(await w.at(), "ready");
});

test("Two late reviewers without room for both start one after the other", async (t) => {
  const w = await ruled(
    t,
    { [second]: onlyCode, [quiet]: onlyCode },
    { review: [first, second, quiet] },
  );
  const request = await reviewed(w);
  await ends(w, request);
  await w.limit({ type: "mac", running: 1 });
  await start(w, request);
  await w.observe();
  await start(w, request, 2);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  assert.deepEqual(await shown(w), ["done", "working", "waiting"]);
  await ends(w, request, 1);
  assert.deepEqual(started(w, request), [0, 1, 2]);
  await ends(w, request, 2);
  const { state } = await w.run();
  assert.ok(state.kind === "ready");
  assert.match(state.note!, /review of Bot 6 is in the answer/);
});

const checked = { final: lead, conflicts: undefined };

test("The answer “Merge” from before a late review does not count, and another check follows", async (t) => {
  const w = await ruled(t, undefined, checked);
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  const request = await reviewed(w);
  await ends(w, request);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  await answer(w, merge);
  await w.observe();
  assert.equal(await w.at(), "ready");
  await start(w, request);
  assert.match(JSON.stringify((await w.run()).checks), /"again".*"newer":true/);
  // Ducky may merge from now on.
  await setMerger(w, "lead");
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  assert.equal(checkers(w).length, 1);
  assert.deepEqual(w.state.merges, []);
  await ends(w, request, 1);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  assert.deepEqual(w.state.merges, []);
  await answer(w, merge);
  w.pass(2);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  assert.equal((await anyway(w, request)).status, 409);
});

test("The words of the owner that Ducky did not send yet still go to the author", async (t) => {
  const w = await ruled(t, undefined, checked);
  const request = await reviewed(w);
  await ends(w, request);
  await w.observe();
  await answer(w, question);
  await w.observe();
  const { checks, id } = await w.run();
  const reply = await w.post("workflows", {
    ...{ type: "reply", id, check: checks![0].requestId },
    text: "Use the shorter name.",
  });
  assert.equal(reply.status, 200);
  await start(w, request);
  assert.match(await lastState(w), /^sent/);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  await ends(w, request, 1);
  await w.observe();
  assert.match(w.state.sent.at(-1)!.prompt, /Use the shorter name\./);
  // The author has work, so no other check started yet.
  assert.equal(checkers(w).length, 1);
});

test("The final check after a late review knows the commit that it read", async (t) => {
  const w = await ruled(t, undefined, checked);
  const request = await reviewed(w);
  await ends(w, request);
  await w.observe();
  await answer(w, merge);
  await w.observe();
  pushes(w);
  await start(w, request);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  await ends(w, request, 1);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  const { body } = await ask(w);
  assert.equal(body.reviewedCommit, w.state.pull!.headRefOid);
});

test("A late reviewer waits for the agent of the final check, whose answer comes too late", async (t) => {
  const w = await ruled(t, undefined, checked);
  const request = await reviewed(w);
  await ends(w, request);
  await w.observe();
  assert.equal(checkers(w).length, 1);
  await start(w, request);
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  assert.match(await noteOf(w), /^The agent that does the final check/);
  w.end(w.agent(checkers(w)[0].requestId));
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  await ends(w, request, 1);
  await w.observe();
  assert.equal(checkers(w).length, 2);
});

test("A late reviewer waits for the agent that got the work back", async (t) => {
  const w = await ruled(t, undefined, checked);
  const request = await reviewed(w);
  await ends(w, request);
  await w.observe();
  await answer(w, back);
  await w.observe();
  assert.match(await lastState(w), /^sent/);
  await start(w, request);
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  w.end(w.agent(request.requestId));
  pushes(w);
  w.pass(3);
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
});

test("A late reviewer waits for the bot that solves the conflicts, and reads its commit", async (t) => {
  const w = await ruled(t, undefined, { conflicts: uuid(4) });
  const request = await reviewed(w);
  await ends(w, request);
  w.state.listed = true;
  w.pull({ conflicts: true, baseRefOid: "c".repeat(40) });
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
  const [solver] = request.workflow!.conflicts!.requestIds;
  await start(w, request);
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
  pushes(w);
  w.pull({ conflicts: false });
  w.end(w.agent(solver));
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1]);
  const { prompt } = w.state.started.at(-1)!;
  assert.ok(prompt.includes(w.state.pull!.headRefOid!));
  await ends(w, request, 1);
  assert.equal(await w.at(), "ready");
  const launches = w.state.started.map((s) => s.requestId);
  assert.equal(new Set(launches).size, launches.length);
});

test("A workflow that the owner stopped starts no skipped reviewer", async (t) => {
  const w = await ruled(t);
  const request = await reviewed(w);
  await w.post("workflows", { type: "stop", id: request.requestId });
  const { body, status } = await anyway(w, request);
  assert.equal(status, 409);
  assert.equal(body.error, "This workflow changed. Check it again.");
  await w.observe();
  assert.deepEqual(started(w, request), [0]);
});

test("The rules last after a restart, and leave with their bot", async (t) => {
  const w = await ruled(t, { [second]: { ...onlyCode, lines: 5 } });
  await w.restart();
  const rule = { sourceId: w.root, botId: second, ...onlyCode, lines: 5 };
  assert.deepEqual((await w.read()).workflows!.rules, [rule]);
  await w.post("bots", { type: "delete", id: second });
  assert.deepEqual((await w.read()).workflows!.rules, []);
});
