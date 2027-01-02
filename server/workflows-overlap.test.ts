import "../testing/setup.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { fixesPath, reviewPath } from "../shared/local.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type LocalFinding } from "../shared/schema/local.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { worktreeBlank } from "../shared/launch.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { ask, keyOf } from "./final.fixture.ts";
import {
  found,
  type Given,
  inReview,
  type Local,
  local,
  setPlace,
  slow,
  testers,
} from "./local.fixture.ts";
import { correctsNow, followLocal, worksInFolder } from "./local.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { NotStarted } from "./refusal.ts";
import { toStart } from "./slots-launchers.ts";
import { type Facts, type Review, type Turn } from "./workflows-types.ts";
import {
  noteOf,
  reasonOf,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// The author corrects the first findings of a review in Ducky while a slow reviewer, in a
// folder of its own, still works.

const [reader, tester, third] = [uuid(2), uuid(5), uuid(6)];

// Two of them are slow.
const three = (more: Given = {}): Given => ({
  ...more,
  settings: { review: [reader, tester, third], ...more.settings },
  async prepare(w) {
    await testers(tester, third)(w);
    await more.prepare?.(w);
  },
});

const recordOf = ({ dbPath }: World, id: string): Run => {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const row = db.prepare("SELECT record FROM workflowRuns WHERE id=?").get(id);
  db.close();
  return JSON.parse(row!.record as string);
};

const recordOfRun = (l: Local) => recordOf(l, l.request.requestId);

// The texts of the findings in each message.
async function messages(l: Local) {
  const all = await l.findings();
  return (recordOfRun(l).local!.sends ?? []).map((s) =>
    s.findings.map((id) => all.find((f) => f.id === id)!.text),
  );
}

const agentAt = (l: Local, place: number) =>
  l.agent(l.reviewers[place].requestId);

const starts = ({ state }: Local) => [state.started.length, state.sent.length];

const [first, second, last] = ["The list is empty.", "It is slow.", "No test."];

// Until the author corrects the first finding and the slow reviewers still work.
async function overlapping(t: TestContext, given = slow()) {
  const l = await inReview(t, given);
  await l.reviews([found(first)]);
  await l.observe();
  assert.deepEqual(await messages(l), [[first]]);
  assert.equal(await l.at(), "waiting review");
  return l;
}

const resume = async (l: Local) => {
  const { id } = await l.task();
  const { status } = await l.post("workflows", { type: "resume", id });
  assert.equal(status, 200);
};

test("The author corrects the first finding while a slow reviewer works in its own folder", async (t) => {
  const l = await overlapping(t);
  assert.deepEqual(starts(l), [3, 2]);
  const shown = await l.task();
  assert.deepEqual([shown.local!.correcting, shown.local!.queued], [1, 0]);
  // Both have their time, for the same task.
  const { working } = (await l.read()).times!;
  assert.deepEqual(
    working.map((w) => [w.use, w.taskId]),
    [
      ["findings-fixer", shown.taskId],
      ["tester", shown.taskId],
    ],
  );
  // Who works now misses no report.
  const [send] = shown.local!.sends;
  assert.ok(!shown.reports?.some((r) => r.id === send));
  // The key of the slow reviewer still opens its review.
  assert.equal((await l.reads(await l.reviewKey(1))).status, 200);
  await l.fixes();
  await l.observe();
  // The next step waits for every reviewer.
  assert.equal(await l.at(), "waiting review");
  // The corrections are not over, because a late review gets another message.
  assert.ok(!recordOfRun(l).done?.includes("fix"));
  assert.deepEqual(starts(l), [3, 2]);
  await l.reviews([found(second)], 1);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  assert.deepEqual(await messages(l), [[first], [second]]);
  await l.fixes();
  await l.observe();
  assert.equal(await l.at(), "waiting open");
});

test("Nobody gets a message while a reviewer that shares the folder works", async (t) => {
  const l = await inReview(t, { settings: { review: [reader, tester] } });
  await l.reviews([found(first)]);
  await l.observe();
  assert.deepEqual(await messages(l), []);
  assert.equal((await l.task()).local!.correcting, 0);
  await l.reviews([], 1);
  await l.observe();
  assert.deepEqual(await messages(l), [[first]]);
});

test("A reviewer that waits for a place in the folder comes before the message", async (t) => {
  const l = await local(t, slow({ settings: { review: [tester, reader] } }));
  await l.limit({ type: "mac", running: 1 });
  await l.writes();
  await l.commits();
  assert.equal(l.state.started.length, 2);
  await l.reviews([found(first)]);
  await l.observe();
  assert.equal(l.state.started.length, 3);
  assert.deepEqual(await messages(l), []);
  await l.reviews([], 1);
  await l.observe();
  assert.deepEqual(await messages(l), [[first]]);
});

test("A reviewer that could not share the folder does not hold back the message", async (t) => {
  const l = await local(t, { settings: { review: [reader, tester] } });
  await l.writes();
  // Somebody else is in the folder when the reviewers start.
  l.state.agents.push({
    ...{ id: "stranger", tool: l.tool, provider: "codex", title: "Other" },
    ...{ parsableTitle: "", status: "running", unread: false, reusable: true },
    ...{ updatedAt: new Date().toISOString(), cwd: l.path, path: l.path },
  });
  await l.commits();
  const { assignments } = await l.read();
  for (const { requestId } of l.reviewers)
    assert.ok(assignments!.find((a) => a.requestId === requestId)!.apart);
  await l.reviews([found(first)]);
  l.end("stranger");
  await l.observe();
  assert.equal(await l.at(), "waiting review");
  assert.deepEqual(await messages(l), [[first]]);
});

test("A tester that works in the folder of the author holds back the message", async (t) => {
  const l = await inReview(t, slow());
  l.set(agentAt(l, 1), { cwd: l.path });
  await l.reviews([found(first)]);
  await l.observe();
  assert.deepEqual(await messages(l), []);
  await l.reviews([], 1);
  await l.observe();
  assert.deepEqual(await messages(l), [[first]]);
});

test("The reviews that come during one turn go together in one message", async (t) => {
  const l = await overlapping(t, three());
  await l.reviews([found(second)], 1);
  await l.observe();
  await l.reviews([found(last)], 2);
  await l.observe();
  assert.deepEqual(await messages(l), [[first]]);
  const { local: shown } = await l.task();
  assert.deepEqual([shown!.correcting, shown!.queued], [1, 2]);
  await l.fixes();
  await l.observe();
  assert.deepEqual(await messages(l), [[first], [second, last]]);
});

test("A late review without a finding sends nothing more", async (t) => {
  const l = await overlapping(t);
  await l.fixes();
  await l.reviews([], 1);
  await l.observe();
  assert.deepEqual(await messages(l), [[first]]);
  assert.equal(await l.at(), "waiting open");
});

test("Without a finding, nobody gets a message", async (t) => {
  const l = await inReview(t, slow());
  await l.reviews();
  await l.observe();
  assert.equal(await l.at(), "waiting review");
  await l.reviews([], 1);
  await l.observe();
  assert.deepEqual(await messages(l), []);
  assert.equal(await l.at(), "waiting open");
});

test("An improvement that nobody asked for starts no message", async (t) => {
  const prepare = (w: World) => setPlace(w, { corrects: "bugs" });
  const l = await inReview(t, slow({ prepare }));
  await l.reviews([found(first, { kind: "improvement" })]);
  await l.observe();
  assert.deepEqual(await messages(l), []);
  assert.equal(await l.at(), "waiting review");
});

test("A late finding names the commit that was read, and an earlier commit can answer it", async (t) => {
  const l = await overlapping(t);
  const { commit } = recordOfRun(l).local!;
  const fixed = await l.fixes();
  await l.reviews([found(second)], 1);
  await l.observe();
  const { body } = await l.reads(l.fixKey(), fixesPath);
  const [finding]: LocalFinding[] = body.findings;
  assert.deepEqual([finding.commit, body.commit], [commit, fixed]);
  assert.match(body.how.rules.join("\n"), /already corrected/);
  const answer = { id: finding.id, answer: "fixed", commit: fixed } as const;
  assert.equal((await l.answers([answer])).status, 200);
  l.end(l.author);
  await l.observe();
  assert.equal(await l.at(), "waiting open");
});

test("A change in the folder before the first message stops the task once the reviewers ended", async (t) => {
  const l = await inReview(t, slow());
  await l.reviews([found(first)]);
  l.change("src/other.ts");
  await l.observe();
  assert.deepEqual(await messages(l), []);
  assert.equal(await l.at(), "waiting review");
  await l.reviews([], 1);
  await l.observe();
  assert.equal(await l.at(), "stopped fix");
  assert.match(await reasonOf(l), /changed since the review/);
});

test("When a reviewer fails, the author ends first, and Resume repeats nothing", async (t) => {
  const l = await overlapping(t, three());
  await l.reviews([found(second)], 1);
  l.end(agentAt(l, 2));
  await l.observe();
  assert.equal(await l.at(), "waiting review");
  assert.match(await noteOf(l), /The task stops once the corrections end\.$/);
  await l.fixes();
  await l.observe();
  assert.equal(await l.at(), "stopped review");
  assert.deepEqual(await messages(l), [[first]]);
  await resume(l);
  // The message goes first.
  await l.observe();
  await l.observe();
  // What was left goes out, and only that reviewer starts again.
  assert.deepEqual(await messages(l), [[first], [second]]);
  assert.equal(l.state.started.length, 5);
  await l.fixes();
  await l.reviews([found(last)], 2);
  await l.observe();
  assert.deepEqual(await messages(l), [[first], [second], [last]]);
});

test("Stop ends the messages", async (t) => {
  const l = await overlapping(t);
  const { id } = await l.task();
  assert.equal((await l.post("workflows", { type: "stop", id })).status, 200);
  const { correcting, queued } = (await l.task()).local!;
  assert.deepEqual([correcting, queued], [0, 0]);
  await l.fixes().catch(() => l.end(l.author));
  l.end(agentAt(l, 1));
  await l.observe();
  await l.observe();
  assert.deepEqual(starts(l), [3, 2]);
});

test("After a stop that the owner can resume, each finding goes out once", async (t) => {
  const l = await overlapping(t);
  const { state } = recordOfRun(l);
  const others: Partial<Run>[] = [
    { state, dismissed: true },
    { state: { kind: "waiting", step: "open" } },
    { state: { kind: "stopped", step: "review", reason: "Sample." } },
  ];
  for (const { dismissed = null, state } of others) {
    l.sql(
      "UPDATE workflowRuns SET record=json_patch(record, json(?))",
      JSON.stringify({ dismissed }),
    );
    l.sql(
      "UPDATE workflowRuns SET record=json_set(record, '$.state', json(?))",
      JSON.stringify(state),
    );
    // Nobody corrects then.
    assert.equal((await l.task()).local!.correcting, 0);
  }
  // Both agents still work, and what they send counts.
  await l.reviews([found(second)], 1);
  await l.fixes();
  await l.observe();
  assert.deepEqual(await messages(l), [[first]]);
  await resume(l);
  await l.observe();
  await l.observe();
  assert.deepEqual(await messages(l), [[first], [second]]);
  assert.deepEqual(starts(l), [3, 3]);
});

test("A restart between two messages repeats no finding", async (t) => {
  const l = await overlapping(t);
  await l.reviews([found(second)], 1);
  await l.restart();
  await l.observe();
  assert.deepEqual(await messages(l), [[first]]);
  await l.fixes();
  await l.restart();
  await l.observe();
  await l.observe();
  assert.deepEqual(await messages(l), [[first], [second]]);
  assert.deepEqual(starts(l), [3, 3]);
});

test("A message that was saved and never sent goes out once, with the late findings", async (t) => {
  const l = await overlapping(t, three());
  const [{ requestId }] = recordOfRun(l).local!.sends!;
  l.sql("DELETE FROM assignments WHERE requestId=?", requestId);
  l.state.sent.pop();
  l.end(l.author);
  await l.reviews([found(second)], 1);
  await l.restart();
  await l.observe();
  await l.observe();
  assert.deepEqual(await messages(l), [[first, second]]);
  assert.equal(recordOfRun(l).local!.sends![0].requestId, requestId);
  assert.equal(l.state.sent.length, 2);
});

test("Two checks at the same time send one message", async (t) => {
  const l = await inReview(t, slow());
  await l.reviews([found(first)]);
  await Promise.all([l.observe(), l.observe()]);
  assert.deepEqual(await messages(l), [[first]]);
  assert.deepEqual(starts(l), [3, 2]);
});

test("With one place, the message keeps its rank and comes before a reviewer that waits", async (t) => {
  const l = await local(t, slow());
  await l.limit({ type: "mac", running: 1 });
  await l.writes();
  await l.commits();
  assert.equal(l.state.started.length, 2);
  await l.reviews([found(first)]);
  // The owner starts another agent, which takes the place just before the message.
  const other = {
    ...l.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  };
  await l.launch(other);
  // This one came later, so it stays behind.
  const planned = l.approved({ taskId: "example/app#3" });
  await l.plan("before", { ...planned, workflow: undefined });
  l.end("before");
  await l.observe();
  await l.observe();
  assert.equal(l.state.started.at(-1)!.requestId, other.requestId);
  const { state } = await l.task();
  assert.ok(state.kind === "waiting" && state.queue, JSON.stringify(state));
  assert.equal(state.step, "review");
  const [send] = recordOfRun(l).local!.sends!;
  l.end(l.agent(other.requestId));
  await l.observe();
  assert.deepEqual(starts(l), [3, 2]);
  assert.deepEqual(recordOfRun(l).local!.sends, [send]);
  await l.fixes();
  await l.observe();
  assert.equal(l.state.started.at(-1)!.requestId, l.reviewers[1].requestId);
  assert.ok(!recordOfRun(l).done?.includes("fix"));
});

test("A message that cannot start leaves the task at its review", async (t) => {
  const l = await inReview(t, slow());
  await l.reviews([found(first)]);
  l.services.orchestrators[0].send = async () => {
    throw new NotStarted("This account is not here.");
  };
  await l.observe();
  const { local, state } = await l.task();
  assert.deepEqual(state, { kind: "waiting", step: "review" });
  assert.equal(local!.sends.length, 1);
});

test("While the message waits for a place, the task says what it waits for", async (t) => {
  const l = await inReview(t, slow());
  await l.reviews([found(first)]);
  // Only the slow reviewer has a place now.
  await l.limit({ type: "mac", running: 1 });
  await l.observe();
  const { state } = await l.task();
  assert.deepEqual(starts(l), [3, 1]);
  assert.ok(state.kind === "waiting" && state.queue, JSON.stringify(state));
  assert.deepEqual([state.step, state.queue.by], ["review", "mac"]);
  await l.limit({ type: "mac", running: 2 });
  await l.observe();
  assert.deepEqual(starts(l), [3, 2]);
});

test("A reviewer that waits starts in the check after the message", async (t) => {
  const l = await local(t, slow());
  await l.limit({ type: "mac", running: 1 });
  await l.writes();
  await l.commits();
  await l.reviews([found(first)]);
  await l.limit({ type: "mac", running: 3 });
  await l.observe();
  assert.deepEqual(starts(l), [2, 2]);
  await l.observe();
  assert.deepEqual(starts(l), [3, 2]);
});

test("Ducky reads the folder only when a message can go out", async (t) => {
  const l = await inReview(t, three());
  let reads = 0;
  const { uncommittedFiles } = l.services.git;
  l.services.git.uncommittedFiles = async (path) => {
    reads++;
    return uncommittedFiles(path);
  };
  // The first reviewer still works in the folder.
  await l.reviews([found(first)], 1);
  await l.observe();
  assert.equal(reads, 0);
  await l.reviews();
  await l.observe();
  assert.ok(reads > 0);
  await l.fixes();
  await l.observe();
  // Nothing is left to send.
  reads = 0;
  await l.observe();
  assert.equal(reads, 0);
});

test("While an answer is missing, a late finding does not make Ducky read the folder", async (t) => {
  const l = await overlapping(t, three());
  let reads = 0;
  const { uncommittedFiles } = l.services.git;
  l.services.git.uncommittedFiles = async (path) => {
    reads++;
    return uncommittedFiles(path);
  };
  l.end(l.author);
  await l.reviews([found(second)], 1);
  await l.observe();
  assert.equal(reads, 0);
  assert.deepEqual(await messages(l), [[first]]);
  assert.equal(await l.at(), "waiting review");
});

test("After Stop during a message, no reviewer that waits starts", async (t) => {
  const l = await local(t, slow());
  await l.limit({ type: "mac", running: 1 });
  await l.writes();
  await l.commits();
  await l.reviews([found(first)]);
  const { id } = await l.task();
  l.services.orchestrators[0].send = async () => {
    await l.post("workflows", { type: "stop", id });
    throw new NotStarted("This account is not here.");
  };
  await l.observe();
  assert.equal(l.state.started.length, 2);
  assert.ok(recordOfRun(l).dismissed);
});

test("When the message cannot start, a reviewer that waits does, and the owner is asked at the end", async (t) => {
  const l = await local(t, slow());
  await l.limit({ type: "mac", running: 1 });
  await l.writes();
  await l.commits();
  await l.reviews([found(first)]);
  const [paseo] = l.services.orchestrators;
  let tries = 0;
  paseo.send = async () => {
    tries++;
    throw new NotStarted("This account is not here.");
  };
  await l.observe();
  // In the same check.
  assert.equal(l.state.started.at(-1)!.requestId, l.reviewers[1].requestId);
  await l.observe();
  const { state } = await l.task();
  assert.ok(state.kind === "waiting" && !state.you, JSON.stringify(state));
  assert.equal(state.step, "review");
  await l.reviews([], 1);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  assert.match(await noteOf(l), /account is not here.*Send again, or/);
  assert.equal(tries, 1);
});

test("A secret still holds the pull request after the corrections", async (t) => {
  const l = await inReview(t, slow());
  await l.reviews([found("A token is in it.", { secret: true })]);
  await l.observe();
  await l.fixes();
  await l.reviews([], 1);
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  assert.match(await noteOf(l), /^A commit has a secret/);
  assert.deepEqual(starts(l), [3, 2]);
});

test("A skipped reviewer that the owner starts meanwhile joins the review", async (t) => {
  const settings = { review: [reader, third, tester] };
  const l = await overlapping(t, slow({ settings, prepare: skip2 }));
  // Between the answer and the check of each minute, which this is about.
  l.byMinute();
  const { id } = await l.task();
  const { requestId } = l.reviewers[1];
  const asked = await l.post("workflows", { type: "review", id, requestId });
  assert.equal(asked.status, 200, JSON.stringify(asked.body));
  await l.observe();
  assert.equal(l.state.started.at(-1)!.requestId, requestId);
  assert.equal(await l.at(), "waiting review");
  assert.equal(recordOfRun(l).late, undefined);
  await l.fixes();
  await l.reviews([found(second)], 1);
  await l.reviews([found(last)], 2);
  await l.observe();
  assert.deepEqual(await messages(l), [[first], [second, last]]);
});

// The rule of the third bot, which reads no small change.
const skip2 = (w: World) =>
  w.post("workflows", {
    ...{ type: "rule", sourceId: w.root, botId: third },
    rule: { lines: 500 },
  });

test("A bot that corrects the findings follows the same rule", async (t) => {
  const l = await inReview(t, slow({ settings: { fix: uuid(3) } }));
  await l.reviews([found(first)]);
  await l.observe();
  assert.equal(await l.at(), "waiting review");
  const [send] = recordOfRun(l).local!.sends!;
  assert.equal(l.state.started.at(-1)!.requestId, send.requestId);
  await l.reviews([found(second)], 1);
  await l.observe();
  assert.deepEqual(await messages(l), [[first]]);
  await l.fixes({}, l.agent(send.requestId));
  await l.observe();
  assert.deepEqual(await messages(l), [[first], [second]]);
});

test("The same rule counts on another computer, also while it does not answer", async (t) => {
  const settings = { openPR: true, review: [reader, tester] };
  const w = await world(t, settings);
  await testers(tester)(w);
  const f = await farWorld(t, settings, "paseo", { w });
  w.state.inDucky = { summary: true };
  const request = await f.start(f.onIt());
  const looks = async () => {
    for (let i = 0; i < 2; i++) await w.observe();
  };
  f.write(request);
  await looks();
  f.write(request);
  await looks();
  const review = request.workflow!.review!;
  const promptOf = (id: string) =>
    f.state.started.find((s) => s.requestId === id)!.prompt;
  // Each key is only in a file there.
  const keyIn = (prompt: string) => {
    const [, file] = /--key "([^"]+)"/.exec(prompt)!;
    return keyOf(readFileSync(f.there.path(file), "utf8").trim() + '"');
  };
  const reviews = async (place: number, text: string) => {
    const { requestId } = review[place];
    const sent = { findings: [found(text)] };
    const key = keyIn(promptOf(requestId));
    const { body, status } = await ask(w, sent, key, reviewPath);
    assert.equal(status, 200, JSON.stringify(body));
    f.set("far-" + requestId, { status: "done" });
  };
  const sends = () => recordOf(w, request.requestId).local!.sends ?? [];
  const { assignments } = await w.read();
  const home = assignments!.find((a) => a.requestId === request.requestId)!;
  assert.ok(home.workspaceId!.startsWith(f.computer + ":"));
  const placeOf = (place: number) =>
    assignments!.find((a) => a.requestId === review[place].requestId)!;
  assert.equal(placeOf(0).worktreeId, home.workspaceId);
  assert.notEqual(placeOf(1).workspaceId, home.workspaceId);
  await reviews(0, first);
  f.there.become("away");
  await looks();
  assert.deepEqual(sends(), []);
  f.there.become("ready");
  await looks();
  assert.equal(await w.at(), "waiting review");
  assert.equal(f.state.sent.length, 2);
  assert.equal(sends().length, 1);
  // The author works when its computer goes away, and comes back.
  f.there.become("away");
  await looks();
  f.there.become("ready");
  await looks();
  assert.deepEqual([sends().length, f.state.sent.length], [1, 2]);
  // Its answer goes over the same connection.
  const { prompt } = f.state.sent.at(-1)!;
  const tree = f.there.path("/srv/trees/" + request.requestId);
  const fixed = f.there.repositories.commit(tree, "Fix the finding");
  const answers = sends()[0].findings.map((id) => ({
    ...{ id, answer: "fixed", commit: fixed },
  }));
  const answer = await ask(w, { answers }, keyIn(prompt), fixesPath);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  await reviews(1, second);
  await looks();
  // Nothing is sent while the author still works.
  assert.equal(f.state.sent.length, 2);
  w.pass(1);
  f.set("far-" + request.requestId, { status: "done" });
  await looks();
  assert.equal(sends().length, 2);
  assert.equal(f.state.sent.length, 3);
  assert.deepEqual([w.state.started, w.state.sent], [[], []]);
});

// What the tools say of a place, on this Mac and on another computer.
for (const [where, prefix] of [
  ["this Mac", ""],
  ["another computer", "computer-1a2b3c4d:"],
]) {
  const home = `${prefix}/trees/author`;
  const own = `${prefix}/trees/own`;
  const approved = (profile: "reviewer" | "tester") => ({
    ...{ profile, prompt: `This worktree is ${worktreeBlank}.` },
  });
  const launch = (more: Partial<Assignment> = {}) =>
    ({ requestId: uuid(41), agentId: "reader", ...more }) as Assignment;
  const catalog = (id?: string, path?: string, agentId = "reader") =>
    ({
      agents: id
        ? [{ id: "reader", launchId: uuid(41), workspace: { id, name: "" } }]
        : [],
      working: path ? [{ agentId, path }] : [],
    }) as unknown as Catalog;
  const author = launch({ workspaceId: home });

  test(`Who works in the folder of the author, on ${where}`, () => {
    const holds = (
      record?: Assignment,
      known = catalog(),
      profile: "reviewer" | "tester" = "tester",
      by: Assignment | undefined = author,
    ) => worksInFolder(approved(profile), record, by, known);
    // Nobody knows the folder of the author.
    assert.ok(
      holds(launch({ workspaceId: own }), undefined, "tester", launch()),
    );
    // It did not start.
    assert.ok(holds(undefined, undefined, "reviewer"));
    assert.ok(!holds(undefined, undefined, "tester"));
    // Its launch says it.
    assert.ok(holds(launch({ worktreeId: home })));
    assert.ok(holds(launch({ workspaceId: home })));
    // Its tool says it, by its ID or by its launch.
    const started = launch({ workspaceId: own });
    assert.ok(holds(started, catalog(home)));
    assert.ok(holds({ ...started, agentId: undefined }, catalog(home)));
    assert.ok(holds({ ...started, requestId: uuid(43) }, catalog(home)));
    assert.ok(holds(started, catalog(own, home)));
    assert.ok(holds(started, catalog(own, home + "/src")));
    // Another agent works there.
    assert.ok(!holds(started, catalog(own, home, "writer")));
    // Another folder whose name only begins in the same way.
    assert.ok(!holds(started, catalog(own, home + "-2")));
    assert.ok(!holds(started, catalog(own, own), "reviewer"));
    assert.ok(!holds(started));
  });
}

const [atWork, ended, none]: Turn[] = [
  { kind: "working" },
  { kind: "done", rested: true },
  { kind: "none" },
];

const commit = "a".repeat(40);

function invented(
  reviews: Partial<Review>[],
  { fix = none, late }: { fix?: Turn; late?: true } = {},
) {
  const [id, by] = [uuid(40), uuid(41)];
  const run = {
    ...{ id, projectId: uuid(100), title: "", createdAt: "" },
    next: { local: {}, fix: { requestId: uuid(42) } },
    ...{ local: { commit }, late: late && [by] },
    state: { kind: "waiting", step: "review" },
  } as unknown as Run;
  const finding = { id: by + ".1", runId: id, reviewer: by, at: "", commit };
  const facts: Facts = {
    now: 0,
    turns: { code: ended, open: none, fix, final: none, conflicts: none },
    reviews: reviews.map((r, i) => ({
      ...{ name: "Bot " + i, posts: false, turn: ended, inFolder: false },
      ...r,
    })),
    local: {
      findings: [{ ...finding, type: "fix" }],
      tree: { head: commit, changes: [] },
    },
  };
  return { run, facts };
}

test("When the author can start is decided from the facts alone", () => {
  const cases: [string, boolean, ReturnType<typeof invented>][] = [
    ["slow, elsewhere", true, invented([{}, { turn: atWork }])],
    ["not started, elsewhere", true, invented([{}, { turn: none }])],
    ["nobody left", false, invented([{}, {}])],
    ["in the folder", false, invented([{ turn: atWork, inFolder: true }])],
    ["will share it", false, invented([{ turn: none, inFolder: true }])],
    [
      "one ended in the folder",
      true,
      invented([{ inFolder: true }, { turn: atWork }]),
    ],
    [
      "the author works",
      false,
      invented([{}, { turn: atWork }], { fix: atWork }),
    ],
    [
      "one failed",
      false,
      invented([{ turn: { kind: "lost", reason: "No." } }, { turn: atWork }]),
    ],
    ["late ones", false, invented([{ turn: none }], { late: true })],
  ];
  for (const [name, expected, { facts, run }] of cases) {
    assert.equal(correctsNow(run, facts), expected, name);
    if (name === "late ones") continue;
    const before = structuredClone({ facts, run });
    const decision = followLocal(run, facts);
    assert.equal("during" in decision, expected, name);
    // The same facts give the same decision, and nothing changes them.
    assert.deepEqual(followLocal(run, facts), decision, name);
    assert.deepEqual({ facts, run }, before, name);
  }
});

test("Without the commit of the author, nobody corrects", () => {
  const { facts, run } = invented([{}, { turn: atWork }]);
  assert.ok(!correctsNow({ ...run, local: {} }, facts));
});

test("A message that waits for a place counts once during the review", () => {
  const { run } = invented([]);
  const send = { requestId: uuid(43), at: "", commit, findings: [] };
  const waits = (more: { failed?: string } = {}, started = false) => {
    const local = { commit, sends: [{ ...send, ...more }] };
    const assignment = () => (started ? {} : undefined);
    const stores = { projects: { assignment }, bots: {}, workflows: {} };
    return toStart({ ...run, local } as Run, stores as never).length;
  };
  assert.equal(waits(), 1);
  assert.equal(waits({}, true), 0);
  assert.equal(waits({ failed: "This account is not here." }), 0);
});
