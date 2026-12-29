import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  answer as answerCheck,
  ask,
  checkers,
  keyOf,
  lastState,
  merge,
  mergeable,
  proof,
  reportOf,
  setMerger,
} from "./final.fixture.ts";
import {
  found,
  inFix,
  inReview,
  local,
  type Local,
  setPlace,
} from "./local.fixture.ts";
import { reviewPath } from "../shared/local.ts";
import { launchPrompt } from "../shared/launch.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import {
  broken,
  byHand,
  lead,
  mainAt,
  noteOf,
  uuid,
} from "./workflows.fixture.ts";

const starts = ({ state }: Local) => [state.started.length, state.sent.length];

// The key of an agent that the owner started.
const keyIn = ({ state }: Local, requestId: string) =>
  keyOf(state.started.find((s) => s.requestId === requestId)!.prompt);

test("A restart between the steps starts nothing twice", async (t) => {
  const l = await local(t);
  // Each step, and what it leaves started: agents, then messages.
  const step = async (act: () => unknown, count: number[], at: string) => {
    await act();
    await l.restart();
    await l.observe();
    await l.restart();
    await l.observe();
    assert.deepEqual([...starts(l), await l.at()], [...count, at]);
  };
  await step(l.writes, [1, 1], "waiting commit");
  await step(l.commits, [2, 1], "waiting review");
  await step(
    () => l.reviews([found("The list is empty.")]),
    [2, 2],
    "waiting fix",
  );
  await step(l.fixes, [2, 3], "waiting open");
  await step(l.opens, [2, 3], "ready");
});

test("A start whose answer got lost is not made again", async (t) => {
  // The tool did what it was asked, and Ducky never knew.
  const lose = (l: Local) => {
    l.state.answer = async () => {
      l.state.answer = undefined;
      throw Error("private");
    };
  };
  const l = await local(t);
  lose(l);
  await l.writes();
  await l.restart();
  await l.observe();
  assert.deepEqual(starts(l), [1, 1]);
  await l.commits();
  await l.reviews([found("The list is empty.")]);
  lose(l);
  await l.observe();
  await l.restart();
  await l.observe();
  assert.deepEqual(starts(l), [2, 2]);
  // The message is on the disk with its findings, so its answers count.
  l.set(l.author, { status: "running" });
  await l.fixes();
  await l.observe();
  assert.deepEqual(starts(l), [2, 3]);
});

test("A message that was stored and never sent goes out once", async (t) => {
  const l = await inReview(t);
  await l.reviews([found("The list is empty.")]);
  // Ducky stops between the two.
  l.state.down = ["paseo"];
  await l.observe();
  l.state.down = [];
  await l.observe();
  const { sends } = (await l.task()).local!;
  assert.equal(sends.length, 1);
  l.sql("DELETE FROM assignments WHERE requestId=?", ...[sends[0]]);
  l.state.sent.pop();
  l.end(l.author);
  await l.restart();
  await l.observe();
  await l.observe();
  assert.equal(l.state.sent.length, 2);
  assert.deepEqual((await l.task()).local!.sends, sends);
});

test("Two checks at the same time start each step once", async (t) => {
  const l = await local(t);
  const both = () => Promise.all([l.observe(), l.observe()]);
  l.change();
  l.end(l.author);
  await both();
  assert.deepEqual(starts(l), [1, 1]);
  const id = l.commit();
  l.says("Ready for review: " + id);
  await both();
  assert.deepEqual(starts(l), [2, 1]);
  await l.reviews([found("The list is empty.")]);
  await both();
  assert.deepEqual(starts(l), [2, 2]);
  assert.equal((await l.task()).local!.sends.length, 1);
  await l.fixes();
  await both();
  assert.deepEqual(starts(l), [2, 3]);
});

test("Two clicks on Send again send once", async (t) => {
  const l = await inFix(t);
  l.end(l.author);
  await l.observe();
  const { id, local: known } = await l.task();
  const request = { type: "resend", id, send: known!.sends.at(-1) };
  const clicks = await Promise.all(
    [1, 2].map(() => l.post("workflows", request)),
  );
  assert.deepEqual(clicks.map((c) => c.status).sort(), [200, 409]);
  await l.observe();
  assert.deepEqual(starts(l), [2, 3]);
});

test("A secret keeps the work on this Mac until the owner replaced it", async (t) => {
  const l = await inFix(t, [found("A token is in it.", { secret: true })]);
  await l.fixes();
  await l.observe();
  // The history still has it.
  assert.equal(await l.at(), "waiting open");
  assert.match(await noteOf(l), /^A commit has a secret/);
  assert.deepEqual(starts(l), [2, 2]);
  const { agents } = await l.read();
  const { unsent } = agents.find((a) => a.id === l.author)!;
  assert.match(unsent!.blocked!, /^A commit has a secret/);
  const { id } = await l.task();
  const [{ id: finding }] = await l.findings();
  const request = { type: "replaced", id, finding };
  assert.equal((await l.post("workflows", request)).status, 200);
  assert.equal((await l.post("workflows", request)).status, 409);
  await l.observe();
  assert.deepEqual(starts(l), [2, 3]);
  const { prompt } = l.state.sent.at(-1)!;
  // The pull request does not help to find it.
  assert.match(prompt, /1 finding: 1 fixed\./);
  assert.doesNotMatch(prompt, /A token is in it/);
});

test("A secret still holds the work after the owner dismissed its task", async (t) => {
  const l = await inFix(t, [found("A token is in it.", { secret: true })]);
  await l.fixes();
  await l.observe();
  const change = async (request: object) =>
    assert.equal((await l.post("workflows", request)).status, 200);
  const { id } = await l.task();
  await change({ type: "stop", id });
  await change({ type: "dismiss", id });
  const unsentOf = async () =>
    (await l.read()).agents.find((a) => a.id === l.author)!.unsent;
  assert.match((await unsentOf())!.blocked!, /^A commit has a secret/);
  const [{ id: finding }] = await l.findings();
  await change({ type: "replaced", id, finding });
  const free = await unsentOf();
  assert.ok(free && !free.blocked, JSON.stringify(free));
  // The workflow is over, so its review says nothing in the pull request.
  assert.deepEqual(free.reviewed, {});
});

test("The owner cannot open the pull request of a secret anyway", async (t) => {
  const l = await inFix(t, [found("A token is in it.", { secret: true })]);
  l.end(l.author);
  await l.observe();
  const { body, status } = await l.goOn("anyway");
  assert.equal(status, 409);
  assert.match(body.error, /^A commit has a secret/);
});

// A project where Ducky merges once the Chief of Staff agrees.
const merging: Parameters<typeof local>[1] = {
  settings: { final: lead },
  async prepare(w) {
    w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
    await setMerger(w, "lead");
  },
};

test("The final check reads the review, and Ducky merges", async (t) => {
  const l = await inFix(t, undefined, merging);
  await l.fixes({ "The list is empty.": "It is never empty." });
  await l.observe();
  await l.opens(mergeable);
  await l.observe();
  assert.equal(checkers(l).length, 1, JSON.stringify(await l.task()));
  const { checks } = await l.task();
  assert.equal(checks!.length, 1);
  await answerCheck(l, merge);
  await l.observe();
  assert.equal(l.state.merges.length, 1);
});

for (const [name, more, reason] of [
  ["a secret", { secret: true }, /^asks: A commit has a secret/],
  ["an open finding", {}, /^asks: .* has findings without an answer/],
] as const)
  test(`A later review with ${name} stops the merge`, async (t) => {
    const l = await inReview(t, merging);
    await l.reviews();
    await l.observe();
    await l.opens(mergeable);
    await l.observe();
    assert.equal(checkers(l).length, 1, JSON.stringify(await l.task()));
    // The owner starts another review of the task meanwhile.
    const second = await byHand(l, "reviewer");
    const sent = await l.sends(
      [found("It is there.", more)],
      keyIn(l, second.requestId),
    );
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    await answerCheck(l, merge);
    await l.observe();
    // The answer of the check does not know the finding.
    assert.equal(l.state.merges.length, 0);
    assert.equal(await l.at(), "waiting fix");
    if (more.secret) l.pull({ headRefOid: await l.fixes() });
    else {
      // Ducky starts it again once before it is for the owner.
      for (const _ of [1, 2]) {
        l.end(l.author);
        await l.observe();
      }
      assert.equal((await l.goOn("anyway")).status, 200);
    }
    l.end(l.agent(second.requestId));
    await l.observe();
    await l.observe();
    if (checkers(l).length > 1) await answerCheck(l, merge);
    await l.observe();
    assert.equal(l.state.merges.length, 0);
    assert.match(await lastState(l), reason);
  });

test("What a review says after the final check needs another one before the merge", async (t) => {
  const l = await inReview(t, merging);
  await l.reviews();
  await l.observe();
  // The check agreed, and the merge waits for the default branch.
  l.state.health = mainAt("b", broken());
  await l.opens({ ...mergeable, mine: true });
  l.state.listed = true;
  await l.observe();
  await answerCheck(l, merge);
  await l.observe();
  const second = await byHand(l, "reviewer");
  const sent = await l.sends(
    [found("The list is empty.")],
    keyIn(l, second.requestId),
  );
  assert.equal(sent.status, 200);
  l.end(l.agent(second.requestId));
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  // The author alone refuses it, so the commit stays.
  await l.fixes({ "The list is empty.": "Not a problem." });
  l.state.health = undefined;
  await l.observe();
  await l.observe();
  assert.equal(l.state.merges.length, 0);
  assert.equal(checkers(l).length, 2);
  await answerCheck(l, merge);
  await l.observe();
  assert.equal(l.state.merges.length, 1);
});

test("A finding that comes just before the merge stops it", async (t) => {
  const l = await inReview(t, merging);
  await l.reviews();
  await l.observe();
  await l.opens({ ...mergeable, mine: true });
  l.state.listed = true;
  await l.observe();
  const second = await byHand(l, "reviewer");
  const id = (await l.task()).checks!.at(-1)!.requestId;
  // Without a finding that is open, only its time says that the check does not know it.
  const { readHealth } = l.services;
  l.services.readHealth = async (...given) => {
    l.services.readHealth = readHealth;
    l.pass(1);
    await l.sends([found("The list is empty.")], keyIn(l, second.requestId));
    l.sql(
      "UPDATE localFindings SET record=json_set(record, '$.answer', json(?))",
      JSON.stringify({
        ...{ kind: "refused", reason: "Not a problem." },
        at: new Date().toISOString(),
      }),
    );
    return readHealth(...given);
  };
  await answerCheck(l, merge);
  await l.observe();
  assert.equal((await l.findings()).length, 1);
  assert.equal(l.state.merges.length, 0);
  l.end(l.agent(second.requestId));
  await l.observe();
  await l.observe();
  assert.notEqual((await l.task()).checks!.at(-1)!.requestId, id);
});

test("A review by hand waits until the author committed the work", async (t) => {
  const l = await local(t);
  await l.writes();
  l.openPull(l.request, { conflicts: false, mine: true });
  l.state.listed = true;
  await l.observe();
  assert.equal(await l.at(), "waiting commit");
  await assert.rejects(byHand(l, "reviewer"), /did not commit it.*Wait until/);
  assert.equal(l.state.started.length, 1);
  await l.commits();
  const { requestId } = await byHand(l, "reviewer");
  const { status } = await l.sends([], keyIn(l, requestId));
  assert.equal(status, 200);
});

test("A review by hand from another project of the repository writes in Ducky too", async (t) => {
  const l = await inReview(t);
  await l.reviews();
  await l.observe();
  await l.opens({ mine: true });
  l.state.listed = true;
  const other = await l.addProject();
  const pull = l.state.pull!;
  const request: LaunchRequest = {
    ...{ requestId: crypto.randomUUID(), orchestrator: l.tool },
    ...{ projectId: other.id, provider: "codex", account: "codex" },
    ...{ instructions: "", profile: "reviewer", prNumber: pull.number },
    revision: pull.headRefOid,
  };
  const prompt = launchPrompt(request, {
    ...{ agents: [], issues: [], errors: {}, tasks: [], prs: [pull] },
    ...{ projects: [other], workflows: (await l.read()).workflows },
  });
  assert.match(prompt, /The review of this work is in Ducky/);
  const { status } = await l.post("launch", { ...request, prompt });
  assert.equal(status, 200);
  const key = keyIn(l, request.requestId);
  assert.equal((await l.reads(key)).body.commit, pull.headRefOid);
  const sent = await l.sends([found("The list is empty.")], key);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal((await l.findings()).length, 1);
});

test("A review by hand on the pull request of the task writes in Ducky", async (t) => {
  const l = await inReview(t);
  await l.reviews();
  await l.observe();
  await l.opens({ mine: true });
  l.state.listed = true;
  assert.equal(await l.at(), "ready");
  const second = await byHand(l, "reviewer");
  const { prompt } = l.state.started.at(-1)!;
  assert.match(prompt, /The review of this work is in Ducky/);
  const answer = await l.sends(
    [found("The list is empty.")],
    keyIn(l, second.requestId),
  );
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  l.end(l.agent(second.requestId));
  await l.observe();
  assert.equal(await l.at(), "waiting fix");
  const head = await l.fixes();
  l.pull({ headRefOid: head });
  await l.observe();
  assert.equal(await l.at(), "ready");
});

test("A review by hand on another pull request stays on GitHub", async (t) => {
  const l = await inReview(t);
  await l.reviews();
  await l.observe();
  await l.opens({ mine: true });
  // GitHub has another pull request there now.
  const { branch, url } = l.state.pull!;
  l.pull({ number: 8, url: url.replace("/7", "/8"), branch: "topic" });
  l.state.listed = true;
  await byHand(l, "reviewer");
  assert.doesNotMatch(l.state.started.at(-1)!.prompt, /in Ducky/);
  l.pull({ number: 7, url, branch });
  // A page from before the pull request opened still shows the comments.
  const request = {
    ...{ requestId: crypto.randomUUID(), orchestrator: l.tool },
    ...{ projectId: l.project.id, provider: "codex", account: "codex" },
    ...{ instructions: "", profile: "reviewer", prNumber: 7 },
    revision: l.state.pull!.headRefOid,
    comments: { account: "sample-owner", audience: "public" },
    prompt: "Review it.",
  };
  const { body, status } = await l.post("launch", request);
  assert.equal(status, 409);
  assert.match(body.error, /The review of this task is in Ducky/);
});

test("Orca reviews and fixes the work on this Mac too", async (t) => {
  const l = await inFix(t, undefined, {
    settings: { fix: uuid(3) },
    tool: "orca",
  });
  await l.fixes({}, l.agent(l.state.started.at(-1)!.requestId));
  await l.observe();
  assert.equal(await l.at(), "waiting open", JSON.stringify(await l.task()));
  await l.opens();
  assert.equal(await l.at(), "ready");
  assert.deepEqual(starts(l), [3, 2]);
});

test("The steps in Ducky wait for a place, as every other one", async (t) => {
  const l = await local(t, {
    settings: { review: [uuid(2), uuid(5)], fix: uuid(3) },
  });
  await l.limit({ type: "mac", running: 1 });
  await l.writes();
  await l.commits();
  const queued = async (step: string) => {
    const { state } = await l.task();
    assert.ok(state.kind === "waiting" && state.queue, JSON.stringify(state));
    assert.equal(state.step, step);
  };
  assert.deepEqual(starts(l), [2, 1]);
  await queued("review");
  await l.reviews([found("The list is empty.")]);
  await l.observe();
  assert.deepEqual(starts(l), [3, 1]);
  // A planned agent takes the place just before the message.
  const other = l.approved({ taskId: "example/app#2" });
  await l.plan("before", { ...other, workflow: undefined });
  l.end("before");
  await l.reviews([], 1);
  await l.observe();
  assert.equal(l.state.started.at(-1)!.requestId, other.requestId);
  await l.observe();
  await queued("fix");
  const { sends } = (await l.task()).local!;
  l.end(l.agent(other.requestId));
  await l.observe();
  assert.deepEqual(starts(l), [5, 1]);
  assert.deepEqual((await l.task()).local!.sends, sends);
  assert.equal(l.state.started.at(-1)!.requestId, sends[0]);
});

test("A planned agent keeps the place of its review", async (t) => {
  const l = await local(t);
  const request = l.approved({ taskId: "example/app#2" });
  await l.plan("before", request);
  await setPlace(l, { in: "github" });
  l.end("before");
  l.pass(3);
  await l.observe();
  const run = await l.run(request.requestId);
  assert.ok(run.local, JSON.stringify(run));
  assert.ok(run.steps.some((s) => s.id === "commit"));
});

// A final check of work that was reviewed in Ducky, which asks its reviewer for a proof.
async function asked(t: TestContext) {
  const l = await inReview(t, merging);
  await l.reviews();
  await l.observe();
  await l.opens(mergeable);
  await l.observe();
  assert.equal(checkers(l).length, 1, JSON.stringify(await l.task()));
  const before = l.state.started.length;
  const [{ requestId: reviewer }] = l.reviewers;
  await answerCheck(l, { ...proof, reviewer });
  await l.observe();
  assert.equal(l.state.started.length, before + 1);
  return Object.assign(l, { asked: l.state.started.at(-1)! });
}

test("A final check asks a reviewer in Ducky, whose report comes with its review", async (t) => {
  const l = await asked(t);
  const { prompt, requestId } = l.asked;
  assert.match(prompt, /Point 1:\n> The list opens in one second\./);
  assert.match(
    prompt,
    /Add `report` to the JSON that you send to \/api\/review/,
  );
  assert.doesNotMatch(prompt, /<(key|address|commit)[^>]*>/);
  const report = reportOf(l.state.pull!.headRefOid);
  const sent = await ask(
    l,
    { findings: [], report },
    keyOf(prompt),
    reviewPath,
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  l.end(l.agent(requestId));
  l.pass(3);
  await l.observe();
  await l.observe();
  assert.equal(checkers(l).length, 2, JSON.stringify(await l.task()));
  const { body } = await ask(l);
  assert.deepEqual(body.reports.at(-1).report.checked, report.checked);
  await answerCheck(l, merge);
  await l.observe();
  assert.equal(l.state.merges.length, 1);
});

test("A new finding of the asked reviewer goes to the fix before another check", async (t) => {
  const l = await asked(t);
  const { prompt, requestId } = l.asked;
  const sent = await l.sends([found("It takes two seconds.")], keyOf(prompt));
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  l.end(l.agent(requestId));
  l.pass(3);
  await l.observe();
  await l.observe();
  assert.equal(await l.at(), "waiting fix", JSON.stringify(await l.task()));
  assert.equal(checkers(l).length, 1);
  l.pull({ headRefOid: await l.fixes() });
  l.pass(3);
  await l.observe();
  await l.observe();
  assert.equal(checkers(l).length, 2, JSON.stringify(await l.task()));
});

test("The asked reviewer sends no review once its check is over", async (t) => {
  const l = await asked(t);
  const key = keyOf(l.asked.prompt);
  assert.equal((await l.reads(key)).status, 200);
  l.end(l.agent(l.asked.requestId));
  l.pass(3);
  await l.observe();
  await l.observe();
  assert.equal(checkers(l).length, 2);
  l.set(l.agent(l.asked.requestId), { status: "running" });
  // It can only say late what it checked.
  assert.equal((await l.sends([found("Late.")], key)).status, 400);
  assert.equal((await l.findings()).length, 0);
});
