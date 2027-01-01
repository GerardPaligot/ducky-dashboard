import "../testing/setup.ts";
import {
  answer,
  ask,
  asks,
  go,
  looking,
  looks,
  planned,
  question,
  setAnswerer,
} from "./unblock.fixture.ts";
import { keyOf } from "./final.fixture.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { blockPath } from "../shared/blocked.ts";
import { hashOf } from "./leads.ts";
import { createDucky } from "./server.ts";

test("The key opens nothing but its blocked agent", async (t) => {
  const l = await looking(t);
  const { w } = l;
  const key = keyOf(looks(w)[0].prompt);
  const { origin, csrf } = w.page();
  const { routes } = createDucky(w.services);
  const others = routes.filter((r) => r.path !== blockPath);
  assert.ok(others.length > 30);
  for (const { method, path } of others) {
    const response = await fetch(origin + path.replace(/:\w+/, l.id), {
      method,
      headers: {
        ...{ origin, "x-ducky-token": csrf, authorization: "Bearer " + key },
        ...(method === "POST" && { "content-type": "application/json" }),
      },
      body: method === "POST" ? "{}" : undefined,
    });
    // They take a key too, but another one.
    const own =
      /^\/api\/(branch|check|comparison|compass\/agent|design-check|end|fixes|garden\/agent|judge|lead|lesson|own-bots\/agent|review|review-choice|split|talk)(\/|$)/.test(
        path,
      );
    assert.equal(response.status, own ? 401 : 403, method + " " + path);
    await response.body?.cancel();
  }
  assert.equal((await ask(w, undefined, "x".repeat(43))).status, 401);
  // What the page has does not open it.
  const page = await fetch(origin + blockPath, {
    headers: { origin, "x-ducky-token": csrf },
  });
  assert.equal(page.status, 401);
});

test("The one that looks reads the facts of its task", async (t) => {
  const l = await looking(t);
  const { status, body } = await ask(l.w);
  assert.equal(status, 200);
  assert.deepEqual(body.task, { id: "example/app#1", title: "Issue 1" });
  assert.deepEqual(body.stepOfThePlan, {
    ...{ reason: "It comes now.", direction: "Keep the change small." },
  });
  assert.equal(body.blockedStep.name, "Open the pull request");
  assert.match(body.blockedStep.why, /no work to send/);
  assert.equal(body.agentSaid, question);
  assert.ok(body.worktreeOfTheAgent.endsWith(l.id));
  assert.deepEqual(body.earlierAnswers, []);
});

test("Ducky takes one answer, also after a lost response", async (t) => {
  const l = await looking(t);
  const { w } = l;
  assert.equal((await ask(w, go)).status, 200);
  assert.equal((await ask(w, go)).status, 200);
  const other = await ask(w, asks);
  assert.equal(other.status, 409);
  assert.match(other.body.error, /already has another answer/);
  assert.equal((await l.block())!.answer!.answers[0].answer, "answer");
  // It has nothing left to read.
  assert.equal((await ask(w)).status, 401);
});

test("A question with another reason to ask is another answer", async (t) => {
  const { w } = await looking(t);
  assert.equal((await ask(w, asks)).status, 200);
  assert.equal((await ask(w, asks)).status, 200);
  assert.equal((await ask(w, { ...asks, because: "cost" })).status, 409);
});

for (const [name, value] of [
  ["no reason", { ...go, reason: "" }],
  ["a word that Ducky does not know", { ...go, answer: "merge" }],
  ["a permission", { ...go, permissions: ["push"] }],
  ["a question without a message", { ...asks, message: undefined }],
  ["a question without a reason to ask", { ...asks, because: undefined }],
  ["a reason that is not in the list", { ...asks, because: "I am not sure" }],
  ["a text that is too long", { ...go, message: "a".repeat(1501) }],
] as const)
  test(`An answer with ${name} is refused, and can be corrected`, async (t) => {
    const l = await looking(t);
    const { status, body } = await ask(l.w, value);
    assert.equal(status, 400);
    assert.ok(body.problems.length);
    assert.ok(body.how.answers);
    assert.equal((await l.block())!.answer, undefined);
    assert.equal((await ask(l.w, go)).status, 200);
  });

test("The key ends with its agent", async (t) => {
  const l = await looking(t);
  const { w } = l;
  w.end(w.agent(looks(w)[0].requestId));
  w.pass(2);
  assert.equal((await ask(w)).status, 401);
  assert.equal((await ask(w, go)).status, 401);
  await l.look();
  assert.equal((await ask(w, go)).status, 401);
  assert.equal((await l.block())!.answer, undefined);
});

test("The key of an earlier look opens nothing", async (t) => {
  const l = await looking(t);
  const { w } = l;
  const [first] = looks(w).map((s) => keyOf(s.prompt));
  await answer(w);
  await l.look();
  l.stops("Another question?");
  await l.look();
  assert.equal(looks(w).length, 2);
  assert.equal((await ask(w, undefined, first)).status, 401);
  assert.equal((await ask(w, asks, first)).status, 401);
  assert.equal((await ask(w)).status, 200);
});

test("A look ends when the project says You", async (t) => {
  const l = await looking(t);
  await setAnswerer(l.w, "you");
  assert.equal((await ask(l.w)).status, 401);
  assert.equal((await ask(l.w, go)).status, 401);
});

test("The key is in no record of Ducky, and the page gets no part of it", async (t) => {
  const l = await looking(t);
  const { w } = l;
  const key = keyOf(looks(w)[0].prompt);
  await answer(w, { ...go, message: "The only message." });
  await l.look();
  const db = new DatabaseSync(w.dbPath, { readOnly: true });
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
    .all();
  const text = JSON.stringify(
    tables.map(({ name }) => db.prepare(`SELECT * FROM "${name}"`).all()),
  );
  db.close();
  assert.ok(!text.includes(key));
  assert.ok(text.includes(hashOf(key)));
  // No launch record has the message: only the history of the task does, twice.
  assert.equal(text.split("The only message.").length, 3);
  assert.ok(!JSON.stringify(await w.read()).includes(key));
});

test("The page gets a part of a long answer, and the one that looks all of it", async (t) => {
  const l = await planned(t);
  const long = "The start. " + "a".repeat(9000) + " The end?";
  l.stops(long);
  await l.look();
  assert.equal((await ask(l.w)).body.agentSaid, long);
  const { said } = (await l.block())!;
  assert.ok(said.length < 3100, String(said.length));
  assert.match(said, /The end\?/);
});

test("No one can start a look or an answer from the page", async (t) => {
  const l = await looking(t);
  const { w } = l;
  const before = [w.state.started.length, w.state.sent.length];
  for (const profile of ["block-checker", "block-fixer"] as const) {
    const request = w.approved({ profile, taskId: "example/app#2" });
    const { status } = await w.post("launch", {
      ...{ ...request, workflow: undefined },
    });
    assert.equal(status, 400, profile);
  }
  assert.deepEqual([w.state.started.length, w.state.sent.length], before);
});

test("The conversation reads the blocked agents, and cannot answer them", async (t) => {
  const l = await looking(t);
  const { w } = l;
  const read = async () => {
    const { project, plans } = (await l.ask("GET")).body;
    return { who: project.whoAnswersABlockedAgent, step: plans[0].steps[0] };
  };
  const looked = await read();
  assert.match(looked.who, /^The Chief of Staff/);
  assert.equal(looked.step.blockedAgents[0].agentSaid, question);
  await answer(w, asks);
  await l.look();
  const { lastAnswerOfItsAgent, blockedAgents } = (await read()).step;
  assert.equal(lastAnswerOfItsAgent, question);
  assert.equal(blockedAgents[0].chiefOfStaff[0].question, asks.question);
  assert.equal((await l.ask("POST", go)).status, 400);
  assert.deepEqual(w.state.sent, []);
});

test("The conversation reads the last answer of a blocked agent that the owner answers", async (t) => {
  const l = await planned(t, { by: "you" });
  l.stops("May I delete the table?");
  await l.look();
  const { project, plans } = (await l.ask("GET")).body;
  assert.equal(project.whoAnswersABlockedAgent, "The owner");
  const [{ blockedAgents, lastAnswerOfItsAgent }] = plans[0].steps;
  assert.equal(lastAnswerOfItsAgent, "May I delete the table?");
  assert.equal(blockedAgents, undefined);
});
