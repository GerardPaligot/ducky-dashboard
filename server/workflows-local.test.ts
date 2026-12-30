import "../testing/setup.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import {
  found,
  inFix,
  inReview,
  local,
  type Local,
  setPlace,
  skipping,
} from "./local.fixture.ts";
import { NotStarted } from "./orchestrators/index.ts";
import { memory } from "./repositories.fixture.ts";
import {
  automatic,
  noteOf,
  reasonOf,
  uuid,
  world,
} from "./workflows.fixture.ts";

// How often the workflow went from one state to another.
function moves({ dbPath }: Local) {
  const db = new DatabaseSync(dbPath);
  const { n } = db.prepare("SELECT count(*) AS n FROM runMoves").get()!;
  db.close();
  return n;
}

test("The bots review and fix the work before GitHub knows about it", async (t) => {
  const l = await local(t);
  // Each write to GitHub that Ducky can make.
  const writes: string[] = [];
  l.services.rerunChecks = async () => void writes.push("rerun");
  l.services.mergePull = async () => void writes.push("merge");
  await l.writes();
  assert.equal(await l.at(), "waiting commit");
  assert.equal(l.state.sent.length, 1);
  const first = await l.commits();
  assert.equal(await l.at(), "waiting review");
  assert.equal(l.state.started.length, 2);
  await l.reviews([found("The list is empty."), found("The name is wrong.")]);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  assert.equal(l.state.sent.length, 2);
  await l.fixes({ "The name is wrong.": "The name comes from the design." });
  // Nothing of all this was for GitHub.
  const before = [...l.state.started, ...l.state.sent].map((s) => s.prompt);
  assert.equal(before.length, 4);
  for (const prompt of before.slice(1)) {
    assert.match(prompt, /do not push/i);
    assert.doesNotMatch(prompt, /open the pull request from/);
    assert.doesNotMatch(prompt, /gh api|Post your findings/);
  }
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  assert.equal(l.state.sent.length, 3);
  const { prompt } = l.state.sent[2];
  assert.match(prompt, /open the pull request from .+ against `main`/);
  assert.match(prompt, /2 findings: 1 fixed, 1 refused\./);
  assert.match(prompt, /Refused: The name comes from the design\./);
  assert.deepEqual([writes, l.state.findingReads], [[], 0]);
  await l.opens();
  const run = await l.run();
  assert.equal(run.state.kind, "ready", JSON.stringify(run.state));
  assert.ok(run.local);
  const { commit, fixed, found: count, open, refused } = run.local;
  assert.deepEqual([commit, count, fixed, refused, open], [first, 2, 1, 1, 0]);
  assert.equal(l.state.sent.length, 3);
});

test("A review without a finding opens the pull request", async (t) => {
  const l = await inReview(t);
  await l.reviews();
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  assert.equal(l.state.sent.length, 2);
  assert.match(l.state.sent[1].prompt, /No finding\./);
  await l.opens();
  assert.equal(await l.at(), "ready");
});

test("A task on GitHub stays as it is when its project goes to Ducky", async (t) => {
  const w = await world(t, automatic);
  // Nobody chose anything, so nothing changes.
  const { workflow } = await w.launch();
  assert.equal(workflow!.local, undefined);
  await setPlace(w);
  w.write({ ...w.approved(), requestId: w.state.started[0].requestId });
  await w.observe();
  assert.equal(await w.at(), "waiting open");
  assert.match(w.state.sent[0].prompt, /Then open the pull request/);
});

test("A change of the setting moves no task", async (t) => {
  const l = await inReview(t);
  await setPlace(l, { in: "github" });
  await l.reviews([found("The list is empty.")]);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  await l.fixes();
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  // The page still offers the other place for one task.
  l.state.inDucky = undefined;
  const other = await l.launch(l.approved({ taskId: "example/app#2" }));
  assert.equal(other.workflow!.local, undefined);
  assert.equal((await l.run(other.requestId)).local, undefined);
});

test("The pull request says nothing of the review where the owner turned that off", async (t) => {
  const l = await inFix(t, undefined, { summary: false });
  await l.fixes();
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  const { prompt } = l.state.sent[2];
  assert.match(prompt, /Then open the pull request/);
  assert.doesNotMatch(prompt, /Reviewed before|The list is empty/);
});

test("Without Open PR, the owner opens it once the review is over", async (t) => {
  const l = await inReview(t, { settings: { openPR: false } });
  await l.reviews();
  await l.observe();
  assert.deepEqual(
    [await l.at(), await noteOf(l)],
    ["waiting open", "Choose Open PR."],
  );
  const { agents } = await l.read();
  const { unsent } = agents.find((a) => a.id === l.author)!;
  assert.match(unsent!.reviewed!.summary!, /No finding/);
  await l.opens();
  assert.equal(await l.at(), "ready");
});

test("The review waits for one commit with all the work", async (t) => {
  const l = await local(t);
  await l.writes();
  l.says("I have a question about the names.");
  await l.observe();
  assert.equal(await l.at(), "waiting commit");
  assert.match(await noteOf(l), /did not say which commit/);
  // Something is left beside the commit.
  const first = l.commit();
  l.change("src/other.ts");
  l.says("Ready for review: " + first);
  await l.observe();
  assert.match(await noteOf(l), /uncommitted changes in src\/other\.ts/);
  const second = l.commit();
  l.says("Ready for review: " + first);
  await l.observe();
  assert.match(await noteOf(l), /not the one that the agent named/);
  assert.equal(l.state.started.length, 1);
  l.says("Ready for review: " + second);
  await l.observe();
  assert.equal(await l.at(), "waiting review");
  assert.equal((await l.task()).local!.commit, second);
  // Ducky asked only once.
  assert.equal(l.state.sent.length, 1);
});

test("A finding without an answer needs the owner, who sends it again", async (t) => {
  const l = await inFix(t);
  l.end(l.author);
  await l.observe();
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  assert.match(await noteOf(l), /1 finding has no answer\. Send again/);
  const { local, state } = await l.task();
  assert.equal(local!.unanswered, true);
  assert.ok(state.kind === "waiting" && state.you);
  // Ducky does not repeat itself.
  assert.equal(l.state.sent.length, 2);
  const old = l.fixKey();
  assert.equal((await l.goOn("resend")).status, 200);
  await l.observe();
  assert.equal(l.state.sent.length, 3);
  assert.equal((await l.task()).local!.sends.length, 2);
  // The page of the first message is too old.
  const { id, local: before } = await l.task();
  const again = { type: "resend", id, send: before!.sends[0] };
  assert.equal((await l.post("workflows", again)).status, 409);
  // The first key is over.
  assert.equal((await l.reads(old, "/api/fixes")).status, 401);
  await l.fixes();
  await l.observe();
  assert.equal(await l.at(), "waiting open");
});

test("The owner opens the pull request without the missing answers", async (t) => {
  const l = await inFix(t);
  l.end(l.author);
  await l.observe();
  assert.equal((await l.goOn("anyway")).status, 200);
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  const { prompt } = l.state.sent.at(-1)!;
  assert.match(prompt, /1 finding: 1 not answered\./);
  assert.match(prompt, /The list is empty\. Not answered\./);
  await l.opens();
  const { local, state } = await l.task();
  assert.ok(state.kind === "ready" && state.open === 1, JSON.stringify(state));
  assert.equal(local!.anyway, true);
});

test("Without a fixer, the findings need the owner", async (t) => {
  const l = await inReview(t, { settings: { fix: undefined } });
  await l.reviews([found("The list is empty.")]);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  assert.match(await noteOf(l), /Nobody fixes them in this project/);
  assert.equal(l.state.sent.length, 1);
  assert.equal((await l.goOn("anyway")).status, 200);
  await l.observe();
  assert.equal(await l.at(), "waiting open");
});

test("A bot fixes the findings in the worktree of the author", async (t) => {
  const l = await inFix(t, undefined, { settings: { fix: uuid(3) } });
  assert.equal(l.state.sent.length, 1);
  const { requestId, prompt } = l.state.started.at(-1)!;
  const { cwd } = l.state.agents.find((a) => a.id === l.agent(requestId))!;
  assert.equal(cwd, l.path);
  assert.match(prompt, /Fix the findings of the review/);
  const commit = await l.fixes({}, l.agent(requestId));
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  // The author wrote the work, so it sends it.
  assert.equal(l.state.sent.at(-1)!.id, l.author);
  await l.opens();
  assert.equal(await l.at(), "ready");
  assert.equal((await l.findings())[0].answer!.kind, "fixed");
  assert.ok(commit);
});

for (const ends of ["fails", "says nothing"])
  test(`A reviewer that ${ends} needs the owner, and Resume starts it again`, async (t) => {
    const l = await inReview(t, { settings: { review: [uuid(2), uuid(5)] } });
    await l.reviews([found("The list is empty.")]);
    const [, second] = l.reviewers;
    const key = await l.reviewKey(1);
    l.end(
      l.agent(second.requestId),
      ends === "fails" ? { status: "failed" } : {},
    );
    await l.observe();
    assert.match(
      await reasonOf(l),
      ends === "fails"
        ? /^Bot 5: The agent failed/
        : /^Bot 5: It ended without a review for Ducky/,
    );
    assert.equal(l.state.started.length, 3);
    const { id } = await l.task();
    assert.equal(
      (await l.post("workflows", { type: "resume", id })).status,
      200,
    );
    await l.observe();
    await l.observe();
    assert.equal(await l.at(), "waiting review");
    assert.equal(l.state.started.length, 4);
    // Only the new one can answer.
    assert.equal((await l.sends([], key)).status, 401);
    await l.reviews([], 1);
    await l.observe();
    assert.equal(await l.at(), "waiting fix");
    assert.equal((await l.findings()).length, 1);
  });

test("The reviewers start together, and one message has all their findings", async (t) => {
  const l = await inReview(t, { settings: { review: [uuid(2), uuid(6)] } });
  assert.equal(l.state.started.length, 3);
  await l.reviews([found("The list is empty.")]);
  await l.observe();
  assert.equal(await l.at(), "waiting review");
  // This one does not comment on GitHub, and Ducky gets its findings too.
  await l.reviews([found("The name is wrong.")], 1);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  const { body } = await l.reads(l.fixKey(), "/api/fixes");
  assert.deepEqual(
    body.findings.map((f: { text: string }) => f.text),
    ["The list is empty.", "The name is wrong."],
  );
});

test("A rule skips a reviewer from what Git says, and the owner starts it anyway", async (t) => {
  const l = await inReview(t, skipping);
  assert.equal(l.state.started.length, 2);
  await l.reviews();
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  await l.opens();
  assert.equal(await l.at(), "ready");
  const { id } = await l.task();
  const { requestId } = l.reviewers[1];
  const answer = await l.post("workflows", { type: "review", id, requestId });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  await l.observe();
  assert.equal(l.state.started.at(-1)!.requestId, requestId);
  // It writes in Ducky, and the author gets what it found.
  await l.reviews([found("The test is missing.")], 1);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  assert.match(l.state.sent.at(-1)!.prompt, /Pull request of this work: 7\./);
  const head = await l.fixes();
  l.pull({ headRefOid: head });
  await l.observe();
  assert.equal(await l.at(), "ready");
});

test("The pull request that the owner opens during the review changes only the end", async (t) => {
  const l = await inReview(t);
  l.openPull(l.request, { conflicts: false });
  await l.observe();
  assert.equal(await l.at(), "waiting review");
  await l.reviews([found("The list is empty.")]);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  assert.match(l.state.sent.at(-1)!.prompt, /Pull request of this work: 7\./);
  const head = await l.fixes();
  // GitHub does not have the commit yet.
  l.services.readBranch = async () => ({ pushed: false });
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  assert.match(await noteOf(l), /does not have the last commits/);
  l.pull({ headRefOid: head });
  await l.observe();
  assert.equal(await l.at(), "ready");
  // Nobody was asked for a second one.
  assert.equal(l.state.sent.length, 2);
});

test("The owner accepts a pull request that misses commits, for one commit only", async (t) => {
  const l = await inFix(t);
  l.end(l.author);
  await l.observe();
  await l.goOn("anyway");
  // The owner rebased the work, then opened its pull request.
  const rebased = () =>
    memory.commitOn(l.root, memory.id(l.root, "origin/main"));
  const head = rebased();
  l.openPull(l.request, { conflicts: false, headRefOid: head });
  l.services.readBranch = async () => ({ pushed: false });
  await l.observe();
  const accept = async (head?: string) => {
    const request = { type: "anyway", id: l.request.requestId, head };
    return (await l.post("workflows", request)).status;
  };
  // Neither answer of the owner stands for the other.
  assert.equal(await l.at(), "waiting open");
  assert.match(await noteOf(l), /does not have the last commits/);
  const { state } = await l.task();
  assert.ok(state.kind === "waiting" && state.head === head);
  assert.equal(await accept(), 409);
  const next = rebased();
  assert.equal(await accept(next), 409);
  // Somebody pushes before the click.
  l.pull({ headRefOid: next });
  await l.observe();
  assert.equal(await accept(head), 409);
  assert.equal(await accept(next), 200);
  await l.observe();
  assert.equal(await l.at(), "ready", JSON.stringify(await l.task()));
});

test("Another push after the owner accepted the pull request asks again", async (t) => {
  const l = await inReview(t);
  await l.reviews();
  const push = () => {
    const base = memory.id(l.root, "origin/main");
    const headRefOid = memory.commitOn(l.root, base);
    if (l.state.pull) l.pull({ headRefOid });
    else l.openPull(l.request, { headRefOid, draft: true });
    return headRefOid;
  };
  l.services.readBranch = async () => ({ pushed: false });
  const head = push();
  await l.observe();
  const request = { type: "anyway", id: l.request.requestId, head };
  assert.equal((await l.post("workflows", request)).status, 200);
  await l.observe();
  assert.match(await noteOf(l), /is a draft/);
  push();
  await l.observe();
  assert.match(await noteOf(l), /does not have the last commits/);
});

test("The owner can open the pull request while the reviewers read", async (t) => {
  const l = await inReview(t);
  const blocked = async () =>
    (await l.read()).agents.find((a) => a.unsent)!.unsent!.blocked;
  assert.equal(await blocked(), undefined);
  // What they do not read could go out with it.
  for (const act of [l.change, l.commit]) {
    act();
    l.pass(1);
    // A page does not wait for `git status` again. The next one has the answer.
    await blocked();
    assert.match((await blocked())!, /Another agent is working|cannot send/);
  }
  memory.reset(l.path, (await l.task()).local!.commit!);
  assert.doesNotMatch(await l.asksToOpen(), /Reviewed before/);
  // The review goes on, and the pull request comes meanwhile.
  await l.observe();
  assert.equal(await l.at(), "waiting review");
  await l.opens();
  await l.reviews([found("The list is empty.")]);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
});

test("Nobody opens the pull request while a bot fixes the findings", async (t) => {
  const l = await inFix(t, undefined, { settings: { fix: uuid(3) } });
  const { agents } = await l.read();
  assert.match(
    agents.find((a) => a.unsent)!.unsent!.blocked!,
    /Another agent is working/,
  );
});

test("After Open PR, the task waits for nobody", async (t) => {
  const l = await inReview(t, { settings: { openPR: false } });
  await l.reviews();
  await l.observe();
  assert.match(await l.asksToOpen(), /No finding/);
  await l.observe();
  const waits = async () => {
    const { state } = await l.task();
    assert.ok(state.kind === "waiting" && state.step === "open");
    return !!state.you;
  };
  assert.equal(await waits(), false);
  // GitHub can show the pull request late, but it does not come any more after that.
  l.end(l.author);
  await l.observe();
  assert.equal(await waits(), false);
  l.pass(3);
  await l.observe();
  assert.equal(await waits(), true);
  assert.equal(await noteOf(l), "Choose Open PR.");
});

test("The summary is there when another agent than the author opens the pull request", async (t) => {
  const l = await inReview(t, { settings: { fix: uuid(3) } });
  await l.reviews([found("The list is empty.")]);
  l.state.agents = l.state.agents.filter((a) => a.id !== l.author);
  await l.observe();
  await l.fixes({}, l.agent(l.state.started.at(-1)!.requestId));
  await l.observe();
  assert.equal(await l.at(), "stopped open");
  assert.match(await l.asksToOpen(), /1 finding: 1 fixed\./);
});

for (const summary of [true, false])
  test(`Open PR keeps ${summary ? "the" : "no"} summary, as the owner approved, after a change of the project`, async (t) => {
    const l = await inReview(t, { settings: { fix: uuid(3) }, summary });
    await l.reviews([found("The list is empty.")]);
    l.state.agents = l.state.agents.filter((a) => a.id !== l.author);
    await l.observe();
    await l.fixes({}, l.agent(l.state.started.at(-1)!.requestId));
    await l.observe();
    assert.equal(await l.at(), "stopped open");
    await setPlace(l, { summary: !summary });
    assert.equal(/1 finding: 1 fixed\./.test(await l.asksToOpen()), summary);
  });

test("After Stop, the author sends the commits of who fixed the findings too", async (t) => {
  const l = await inFix(t, undefined, { settings: { fix: uuid(3) } });
  await l.fixes({}, l.agent(l.state.started.at(-1)!.requestId));
  const { id } = await l.task();
  assert.equal((await l.post("workflows", { type: "stop", id })).status, 200);
  const prompt = await l.asksToOpen();
  assert.equal(l.state.sent.at(-1)!.id, l.author);
  assert.match(prompt, /also when another agent made them/);
  assert.doesNotMatch(prompt, /Reviewed before/);
});

test("Findings that nobody can get any more need the owner once", async (t) => {
  const l = await inReview(t);
  await l.reviews([found("The list is empty.")]);
  l.state.agents = l.state.agents.filter((a) => a.id !== l.author);
  await l.observe();
  assert.match(await noteOf(l), /1 finding has no answer\. Its agent is no/);
  const { local } = await l.task();
  assert.deepEqual([local!.unanswered, local!.sends], [true, []]);
  const before = moves(l);
  for (let i = 0; i < 3; i++) await l.observe();
  assert.equal(moves(l), before);
  assert.equal((await l.goOn("anyway")).status, 200);
});

test("A message that the tool refuses is not tried again before the owner acts", async (t) => {
  const l = await inReview(t, { settings: { fix: uuid(3) } });
  await l.reviews([found("The list is empty.")]);
  let tries = 0;
  l.state.queue = async () => {
    tries++;
    throw new NotStarted("This account is not here.");
  };
  await l.observe();
  assert.match(await noteOf(l), /account is not here.*Send again, or/);
  const before = moves(l);
  for (let i = 0; i < 3; i++) await l.observe();
  assert.deepEqual([tries, moves(l)], [1, before]);
  l.state.queue = undefined;
  assert.equal((await l.goOn("resend")).status, 200);
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  assert.equal(l.state.started.length, 3);
});

test("A reviewer that starts later does not take the answers of who fixes", async (t) => {
  const l = await inFix(t, undefined, skipping);
  const { id } = await l.task();
  const { requestId } = l.reviewers[1];
  const request = { type: "review", id, requestId };
  assert.equal((await l.post("workflows", request)).status, 200);
  await l.observe();
  assert.equal(await l.at(), "waiting review");
  await l.fixes();
  l.pass(3);
  await l.observe();
  // It reads what the fix left.
  assert.equal(l.state.started.at(-1)!.requestId, requestId);
});

test("The answers count after the workflow stopped, but not once the owner ended it", async (t) => {
  const l = await inFix(t);
  l.sql(
    "UPDATE workflowRuns SET record=json_set(record, '$.state', json(?))",
    JSON.stringify({ kind: "stopped", step: "fix", reason: "Sample." }),
  );
  assert.equal((await l.reads(l.fixKey(), "/api/fixes")).status, 200);
  await l.post("workflows", { type: "dismiss", id: l.request.requestId });
  assert.equal((await l.reads(l.fixKey(), "/api/fixes")).status, 401);
});

test("The owner opens the pull request before the commit was asked for", async (t) => {
  const l = await local(t);
  l.change();
  const commit = l.commit();
  l.openPull(l.request, { conflicts: false });
  l.end(l.author);
  await l.observe();
  assert.equal(await l.at(), "waiting review", JSON.stringify(await l.task()));
  assert.equal(l.state.sent.length, 0);
  assert.equal((await l.task()).local!.commit, commit);
  await l.reviews();
  await l.observe();
  assert.equal(await l.at(), "ready");
});

test("Nobody takes what somebody else left in the worktree", async (t) => {
  const l = await inReview(t);
  await l.reviews([found("The list is empty.")]);
  l.change("notes.md");
  await l.observe();
  assert.match(await reasonOf(l), /uncommitted changes in notes\.md/);
  assert.equal(l.state.sent.length, 1);
});

test("A task that waits for the owner says so once, in the place of its agents", async (t) => {
  const l = await inFix(t);
  const before = (await l.news()).length;
  const since = async () => (await l.news()).slice(before);
  l.end(l.author);
  for (let i = 0; i < 2; i++) {
    await l.observe();
    l.pass(3);
  }
  assert.deepEqual(await since(), ["workflow-stopped"]);
  // The owner acted, and it comes back to the same place.
  await l.goOn("resend");
  await l.observe();
  l.pass(3);
  l.end(l.author);
  await l.observe();
  assert.deepEqual(await since(), ["workflow-stopped", "workflow-stopped"]);
});
