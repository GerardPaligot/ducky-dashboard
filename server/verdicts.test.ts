import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answer,
  ask,
  back,
  checkers,
  checking,
  keyOf,
  lastState,
  merge,
  pushes,
  question,
  verdictOf,
} from "./final.fixture.ts";
import { createDucky } from "./server.ts";

test("The agent of a check reads what Ducky knows", async (t) => {
  const w = await checking(t);
  await answer(w, { ...back, reason: "Write to somebody@example.com again." });
  await w.observe();
  w.pass(2);
  w.end(w.agent(w.request.requestId));
  pushes(w);
  w.pull({
    ...{ ci: "failed", unresolved: 2 },
    checks: [
      { name: "Build", status: "passed" },
      { name: "Tests", status: "failed" },
    ],
  });
  await w.observe();
  const { status, body } = await ask(w);
  assert.equal(status, 200);
  const { how, readAt, earlierAnswers, findings, ...facts } = body;
  assert.ok(how && Date.parse(readAt));
  assert.deepEqual(findings, []);
  assert.deepEqual(facts, {
    notRead: [],
    task: { id: "example/app#1", title: "Issue 1" },
    pullRequest: {
      ...{ number: 7, url: "https://github.com/example/app/pull/7" },
      ...{ repository: "example/app", base: "main" },
      commit: w.state.pull!.headRefOid,
      headNow: w.state.pull!.headRefOid,
      ...{ ci: "failed", failedChecks: ["Tests"], openComments: 2 },
      conflicts: false,
    },
    reviewedCommit: "No reviewer of the workflow read it.",
  });
  assert.equal(earlierAnswers.length, 1);
  assert.equal(earlierAnswers[0].answer, "back");
  assert.equal(earlierAnswers[0].reason, "Write to <address> again.");
  w.state.githubDown = true;
  const down = await ask(w);
  assert.equal(down.status, 200);
  assert.match(down.body.notRead[0], /could not read the pull request/);
});

test("The first answer counts, and the same one again is a success", async (t) => {
  const w = await checking(t);
  const given = verdictOf(w, question);
  assert.equal((await ask(w, given)).status, 200);
  assert.equal((await ask(w, given)).status, 200);
  const other = await ask(w, verdictOf(w, merge));
  assert.equal(other.status, 409);
  // It has nothing more to read.
  assert.equal((await ask(w)).status, 401);
  assert.equal((await w.run()).checks![0].answer!.kind, "ask");
  w.end(w.agent(checkers(w)[0].requestId));
  await w.observe();
  assert.equal((await ask(w, given)).status, 200);
  assert.match(await lastState(w), /^asks/);
});

test("An answer that Ducky cannot take changes nothing", async (t) => {
  const w = await checking(t);
  const wrong = await ask(w, {
    ...verdictOf(w, merge),
    commit: "f".repeat(40),
  });
  assert.equal(wrong.status, 409);
  for (const body of [
    {},
    { ...verdictOf(w, merge), reason: " " },
    { ...verdictOf(w, merge), reason: "x".repeat(1501) },
    { ...verdictOf(w, merge), merge: true },
    { ...verdictOf(w, back), to: "you" },
    { ...verdictOf(w, merge), decisions: undefined },
    { ...verdictOf(w, question), because: undefined },
    { ...verdictOf(w, question), because: "I am not sure" },
    { ...verdictOf(w, question), recommend: undefined },
  ]) {
    const { status, body: said } = await ask(w, body);
    assert.equal(status, 400);
    assert.ok(said.problems.length && said.how);
  }
  assert.equal((await w.run()).checks![0].answer, undefined);
  // It can correct it.
  assert.equal((await ask(w, verdictOf(w, merge))).status, 200);
});

test("The key of a check ends with its check", async (t) => {
  const w = await checking(t);
  const first = keyOf(checkers(w)[0].prompt);
  // The pull request changes while the agent works, so its answer is about nothing.
  pushes(w);
  w.end(w.agent(checkers(w)[0].requestId));
  await w.observe();
  assert.equal(checkers(w).length, 2);
  const second = keyOf(checkers(w)[1].prompt);
  assert.notEqual(second, first);
  assert.equal((await ask(w, undefined, first)).status, 401);
  assert.equal((await ask(w, verdictOf(w, merge), first)).status, 401);
  assert.equal((await ask(w, undefined, second)).status, 200);
  await w.post("workflows", { type: "stop", id: (await w.run()).id });
  assert.equal((await ask(w, undefined, second)).status, 401);
  assert.equal((await ask(w, verdictOf(w, merge), second)).status, 401);
});

test("The key opens nothing but its check", async (t) => {
  const w = await checking(t);
  const key = keyOf(checkers(w)[0].prompt);
  const { routes } = createDucky(w.services);
  for (const { method, path } of routes) {
    // `screenshots.test.ts` tests the images of a check.
    if (path.startsWith("/api/check")) continue;
    const { status } = await ask(
      w,
      method === "POST" ? {} : undefined,
      key,
      path.replace(/:\w+/, w.request.requestId),
    );
    assert.equal(
      status,
      /^\/api\/(blocked|design-check|end|fixes|judge|lead|lesson|review|talk|talk\/answers\/:agent)$/.test(
        path,
      )
        ? 401
        : 403,
      method + " " + path,
    );
  }
  assert.equal((await ask(w, undefined, "x".repeat(43))).status, 401);
  // The page token is no key.
  const { origin, csrf } = w.page();
  const page = await fetch(origin + "/api/check", {
    headers: { origin, "x-ducky-token": csrf },
  });
  assert.equal(page.status, 401);
});

test("The check starts in the worktree of the work, and says what it is about", async (t) => {
  const w = await checking(t);
  const [{ prompt }] = checkers(w);
  assert.ok(prompt.includes(w.state.pull!.headRefOid!));
  assert.ok(prompt.includes(w.page().origin + "/api/check"));
  assert.doesNotMatch(prompt, /<(key|address|commit|number)[^>]*>/);
  assert.ok(w.state.agents.at(-1)!.path?.endsWith(w.request.requestId));
});
