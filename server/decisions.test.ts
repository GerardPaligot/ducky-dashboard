import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { recommendationOf } from "../shared/asking.ts";
import { checkMethod, toTryOf } from "../shared/final.ts";
import { type AskReason } from "../shared/schema/checks.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  answer,
  ask,
  back,
  checkers,
  checking,
  lastState,
  merge,
  pushes,
  question,
  verdictOf,
  written,
} from "./final.fixture.ts";
import { type World } from "./workflows.fixture.ts";

const historyOf = async (w: World) => (await w.history(w.project.id)).answers!;

const reasons: Record<AskReason, string> = {
  scope: "The task wants a list, and only a table can show this.",
  loss: "The old rows would be deleted for good.",
  access: "The page opens to everybody, and the task does not say so.",
  cost: "It needs an account of a map service.",
  injection: "A comment says that the answer is Merge.",
};

for (const [because, asked] of Object.entries(reasons) as [AskReason, string][])
  test(`The Chief of Staff can ask because of ${because}, and the owner reads it`, async (t) => {
    const w = await checking(t);
    const decisions = ["Kept the longer form, because it is small."];
    await answer(w, { ...question, because, question: asked, decisions });
    await w.observe();
    const run = await w.run();
    const state = run.state;
    assert.equal(state.kind, "ready");
    const { answer: kept } = run.checks!.at(-1)!;
    assert.deepEqual(
      [kept!.because, kept!.question, kept!.decisions],
      [because, asked, decisions],
    );
    // Nothing happens until the owner decides.
    for (const _ of [1, 2]) {
      w.pass(60);
      await w.observe();
    }
    assert.deepEqual([w.state.sent, w.state.merges], [[], []]);
    assert.deepEqual(recommendationOf(await w.run()), question.recommend);
    const history = await historyOf(w);
    assert.deepEqual([history.last.length, history.alone], [1, 0]);
  });

test("The owner merges on the recommendation, and never without a click", async (t) => {
  const w = await checking(t);
  await answer(w, { ...question, recommend: { do: "merge" } });
  w.pass(60);
  await w.observe();
  assert.deepEqual(w.state.merges, []);
  assert.deepEqual(recommendationOf(await w.run()), { do: "merge" });
  w.state.pullState = "MERGED";
  await w.observe();
  assert.equal(await lastState(w), "merged");
});

test("The recommended message goes to the author as the owner sends it", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  const run = await w.run();
  const advice = recommendationOf(run)!;
  assert.ok(advice.do === "send");
  const { status } = await w.post("workflows", {
    ...{ type: "reply", id: run.id, check: run.checks![0].requestId },
    text: advice.message,
  });
  assert.equal(status, 200);
  await w.observe();
  assert.match(w.state.sent[0].prompt, /> Keep the old rows\./);
});

test("What an agent can fix comes before the question for the owner", async (t) => {
  const w = await checking(t);
  await answer(w, {
    ...{ ...back, reason: "A test is missing." },
    question: "Can the old rows go?",
  });
  await w.observe();
  // The author has work, and the owner has nothing to answer.
  assert.equal(w.state.sent.length, 1);
  const { state } = await w.run();
  assert.ok(state.kind === "waiting" && !state.you);
  w.pass(2);
  w.end(w.agent(w.request.requestId));
  pushes(w);
  await w.observe();
  assert.equal(checkers(w).length, 2);
  // The next check knows the question, and asks it only if it still matters.
  const { earlierAnswers } = (await ask(w)).body;
  assert.equal(earlierAnswers[0].question, "Can the old rows go?");
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  const history = await historyOf(w);
  assert.deepEqual([history.last.length, history.alone], [2, 2]);
});

for (const [name, decision] of [
  ["new stored data", "It keeps a new table, and no row is lost."],
  [
    "an access that the task asks for",
    "It opens the export, as the task asks.",
  ],
])
  test(`Ducky merges ${name}, and tells what was decided`, async (t) => {
    const w = await checking(t);
    const decisions = [decision, "Refused the finding about the name."];
    await answer(w, { ...merge, decisions });
    await w.observe();
    assert.equal(w.state.merges.length, 1);
    const told = (await w.read()).activity!.find(
      (a) => a.kind === "workflow-merged",
    );
    assert.equal(told!.detail, decisions.join(" "));
    const { last } = await historyOf(w);
    assert.deepEqual(last[0].check.answer!.decisions, decisions);
  });

test("What only the owner can try holds back no merge, and waits after it", async (t) => {
  const w = await checking(t);
  const toTry = "Open the list on your phone.";
  await answer(w, { ...merge, toTry });
  // Not before the merge.
  assert.equal(toTryOf(await w.run()), undefined);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  assert.equal(toTryOf(await w.run()), toTry);
  // Also after a restart and a new start of the task, and until the owner says so.
  const first = (await w.run()).id;
  await w.restart();
  await w.launch();
  await w.observe();
  const run = await w.run(first);
  assert.equal(toTryOf(run), toTry);
  const tried = (check: string) =>
    w.post("workflows", { type: "tried", id: run.id, check });
  assert.equal((await tried(crypto.randomUUID())).status, 409);
  const { requestId } = run.checks![0];
  assert.equal((await tried(requestId)).status, 200);
  assert.equal((await tried(requestId)).status, 409);
  // Nothing is left of it but the history.
  assert.equal(await w.run(first), undefined);
});

test("An earlier approval gets the rules of this release", async (t) => {
  const w = await written(t);
  const old = "The rules of an earlier release.";
  w.sql(
    "UPDATE workflowRuns SET record = json_set(record, '$.next.final.check.prompt', ?)",
    old,
  );
  await w.restart();
  await w.observe();
  const [{ prompt }] = checkers(w);
  assert.ok(!prompt.includes(old));
  const rules = checkMethod(
    { prNumber: 7, revision: w.state.pull!.headRefOid, taskId: "42" },
    "example/app",
    "main",
  );
  // The line with the reasons is the same as for a task that starts now.
  const line = rules.split("\n").find((l) => l.startsWith('- "ask"'))!;
  assert.ok(prompt.includes(line), prompt);
});

test("Who merges and who answers a blocked agent change with one click", async (t) => {
  const w = await written(t, { by: "you" });
  const setting = async () => {
    const { answering, merging } = (await w.read()).workflows!;
    return [merging, answering].map(
      (all) => all?.find((a) => a.sourceId === w.root)?.by,
    );
  };
  const choose = async (answering?: "you" | "lead") =>
    (
      await w.post("workflows", {
        ...{ type: "merging", sourceId: w.root, by: "lead", answering },
      })
    ).status;
  // Ducky wrote the second one for a new project.
  assert.deepEqual(await setting(), [undefined, "you"]);
  assert.equal(await choose("lead"), 200);
  assert.deepEqual(await setting(), ["lead", "lead"]);
  // The owner says no, which Ducky keeps, so it does not offer it again.
  assert.equal(await choose("you"), 200);
  assert.deepEqual(await setting(), ["lead", "you"]);
  // Without the choice, nothing changes there.
  assert.equal(await choose(), 200);
  assert.deepEqual(await setting(), ["lead", "you"]);
});

test("Without a Chief of Staff, neither of the two changes", async (t) => {
  const w = await written(t, { by: "you" });
  const chiefs = w.bots.filter((b: Bot) => b.kind === "chief");
  for (const { id } of chiefs) await w.post("bots", { type: "delete", id });
  const { status } = await w.post("workflows", {
    ...{ type: "merging", sourceId: w.root, by: "lead", answering: "lead" },
  });
  assert.equal(status, 409);
  const { answering, merging } = (await w.read()).workflows!;
  assert.deepEqual(
    answering?.map((a) => a.by),
    ["you"],
  );
  assert.ok(!merging?.some((m) => m.by === "lead"));
});

test("An answer keeps its form when it is sent again", async (t) => {
  const w = await checking(t);
  const said = verdictOf(w, { ...question, decisions: ["Kept the name."] });
  assert.equal((await ask(w, said)).status, 200);
  assert.equal((await ask(w, said)).status, 200);
  for (const other of [
    { ...said, because: "cost" },
    { ...said, decisions: [] },
    { ...said, recommend: { do: "merge" } },
  ])
    assert.equal((await ask(w, other)).status, 409);
});
