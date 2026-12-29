import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { instructionLimit, promptLimit } from "../shared/schema/launch.ts";
import { comparisonPath } from "../shared/bug-tests.ts";
import { reviewPath } from "../shared/local.ts";
import {
  commentOf,
  errorOf,
  matcher,
  reviewer,
  tested,
} from "./bug-tests.fixture.ts";
import { found, proof } from "./local.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

test("A whole test with one version counts each known bug once", async (t) => {
  const b = await tested(t);
  const before = await b.show();
  assert.deepEqual(
    [before.bugs.length, before.missing, before.tests],
    [10, 0, []],
  );
  assert.ok(before.bugs.every((bug) => bug.usable));
  assert.deepEqual(before.bugs[0].foundBy, [reviewer]);
  await b.begin();
  await b.finish();
  assert.equal(b.launches().length, 4);
  const [shown] = (await b.show()).tests;
  assert.equal(shown.compared, 2);
  const { result } = shown;
  assert.deepEqual([result.bugs, result.clear], [2, undefined]);
  assert.deepEqual(
    result.versions.map((v) => [v.found, v.others]),
    [[2, 2]],
  );
  assert.equal(result.others.length, 2);
  assert.equal(result.old, false);
});

test("Two versions read the same commits, and both count", async (t) => {
  const b = await tested(t);
  await b.begin({ change: b.change() });
  const done = await b.finish();
  assert.deepEqual(
    done.cases.map((c) => [c.pull, c.commit, c.start]),
    [110, 109].map((pull) => [pull, b.commits.get(pull), b.main]),
  );
  assert.equal(b.launches().length, 6);
  for (const one of done.cases)
    for (const { id } of one.reviews)
      assert.ok(
        b
          .launches()
          .find((l) => l.requestId === id)!
          .prompt.includes(`Check out ${one.commit} detached`),
      );
  const [{ result }] = (await b.show()).tests;
  assert.deepEqual(
    result.versions.map((v) => [v.found, v.others]),
    [
      [2, 2],
      [2, 0],
    ],
  );
  assert.equal(result.clear, false);
  assert.ok(result.versions.every((v) => v.time >= 0));
});

test("Nine bugs are too few, and the page says that one is missing", async (t) => {
  const b = await tested(t, { pulls: 9 });
  assert.equal((await b.show()).missing, 1);
  const { status, body } = await b.start();
  assert.equal(status, 409);
  assert.match(body.error, /needs 10 known bugs, and 1 is missing/);
  // A bug of any bot of the project counts.
  b.addBug(150, { botId: uuid(5) });
  assert.equal((await b.show()).missing, 0);
  assert.equal((await b.start()).status, 200);
});

test("A bug that the owner takes out does not count, until it is back", async (t) => {
  const b = await tested(t);
  const send = (out: boolean) =>
    b.w.post("bug-tests", {
      ...{ type: "bug", projectId: b.w.project.id, pull: 101, out },
      findings: [commentOf(101)],
    });
  assert.equal((await send(true)).status, 200);
  const shown = await b.show();
  assert.equal(shown.missing, 1);
  assert.deepEqual(
    shown.bugs.filter((bug) => bug.takenOut).map((bug) => bug.pull),
    [101],
  );
  assert.equal((await b.start()).status, 409);
  await send(false);
  assert.equal((await b.show()).missing, 0);
});

test("A commit that is gone is not usable, and one that origin has is fetched", async (t) => {
  const b = await tested(t, { pulls: 9 });
  b.addBug(120, { commit: "d".repeat(40) });
  const there = memory.commitOn(b.w.github, memory.id(b.w.github), "Far");
  assert.ok(there);
  b.addBug(121, { commit: there });
  const { bugs, missing } = await b.show();
  assert.deepEqual(
    [120, 121].map((pull) => {
      const bug = bugs.find((x) => x.pull === pull)!;
      return [bug.usable, bug.reason];
    }),
    [
      [false, "Ducky cannot read its commit now."],
      [true, undefined],
    ],
  );
  assert.equal(missing, 0);
});

test("A commit is usable again soon after the network is back", async (t) => {
  const b = await tested(t, { pulls: 9 });
  const far = memory.commitOn(b.w.github, memory.id(b.w.github), "Far");
  b.addBug(120, { commit: far });
  const { git } = b.w.services;
  const { fetchCommit } = git;
  let asked = 0;
  git.fetchCommit = async () => {
    asked++;
    throw Error("private");
  };
  assert.equal((await b.show()).missing, 1);
  // The page does not ask again each time.
  assert.equal((await b.show()).missing, 1);
  assert.equal(asked, 1);
  git.fetchCommit = fetchCommit;
  b.w.pass(1);
  assert.equal((await b.show()).missing, 0);
  await b.begin();
  // What origin gave is not asked again.
  git.fetchCommit = () => assert.fail("It is known.");
  assert.equal((await b.show()).missing, 0);
});

test("The change of a review in Ducky starts where its run says", async (t) => {
  const b = await tested(t, { pulls: 9 });
  const start = memory.commitOn(b.w.root, b.main, "Not of this task");
  const commit = memory.commitOn(b.w.root, start, "The task");
  const { launch } = b.addBug(120, { commit });
  b.addRun(launch, { commit, start });
  await b.begin({ pulls: 10 });
  const one = b.test().cases.find((c) => c.pull === 120)!;
  assert.deepEqual([one.commit, one.start], [commit, start]);
});

test("The start of a change is where it left its base, also after a merge commit", async (t) => {
  const b = await tested(t, { pulls: 9 });
  // The default branch now has the reviewed commit itself.
  const merged = memory.commitOn(b.w.root, b.main, "Merged");
  memory.setRef(b.w.root, "refs/remotes/origin/main", merged);
  b.addBug(130, { commit: merged });
  // Its base is already the commit, so nobody knows where the change starts.
  b.addBug(131, { commit: merged, base: merged });
  const { bugs } = await b.show();
  assert.equal(bugs.find((x) => x.pull === 131)!.usable, false);
  assert.equal(
    bugs.find((x) => x.pull === 131)!.reason,
    "Ducky cannot tell where its change starts.",
  );
  const { cases } = await b.begin({ pulls: 1 });
  assert.deepEqual(
    cases.map((c) => [c.pull, c.commit, c.start]),
    [[130, merged, b.main]],
  );
});

test("Each refusal of a start says what is missing", async (t) => {
  const b = await tested(t, { assistant: false });
  const refused = async (more: object, status: number, why: RegExp) => {
    const answer = await b.start(more);
    assert.equal(answer.status, status, JSON.stringify(answer.body));
    assert.match(errorOf(answer), why);
  };
  await refused({ projectId: uuid(77) }, 404, /project/);
  await refused({ botId: uuid(77) }, 404, /bot is not there/);
  // The Implementer.
  await refused({ botId: uuid(1) }, 409, /Only a bot that reviews/);
  await refused({}, 409, /no Assistant/);
  await b.w.post("bots", {
    type: "save",
    bots: [
      {
        ...{ ...b.w.bots[1], id: matcher, name: "Mole", kind: "assistant" },
        comments: false,
      },
    ],
  });
  await refused(
    { change: { ...b.change(" Be brief.\n") } },
    409,
    /the bot as it is now/,
  );
  await refused({ pulls: 11 }, 400, /Check the change/);
  assert.equal(b.test(), undefined);
  const requestId = uuid(60);
  await b.begin({ requestId });
  // The same click again, and another one.
  assert.equal((await b.start({ requestId })).status, 200);
  await refused({}, 409, /already runs in this project/);
  assert.equal(b.store.all().length, 1);
});

test("Two clicks at once start one test", async (t) => {
  const b = await tested(t);
  const answers = await Promise.all([b.start(), b.start()]);
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409]);
  assert.equal(b.store.all().length, 1);
});

test("A version whose prompt is too long starts nothing", async (t) => {
  const b = await tested(t);
  // The longest instructions still fit in the prompts of today.
  const change = b.change("x".repeat(instructionLimit.project));
  const { project } = promptLimit;
  t.after(() => (promptLimit.project = project));
  promptLimit.project = instructionLimit.project;
  const { status, body } = await b.start({ change });
  assert.equal(status, 409);
  assert.match(
    body.error,
    /^The instructions are [1-9]\d* characters too long/,
  );
  assert.equal(b.store.all().length, 0);
  promptLimit.project = project;
  assert.equal((await b.start({ change })).status, 200);
});

test("A review needs the kind of each finding and the proof of each bug", async (t) => {
  const b = await tested(t);
  await b.begin();
  await b.next();
  const id = b.last().requestId;
  // What the agent reads is what a review in Ducky gives.
  const read = await b.ask(reviewPath, b.key());
  assert.equal(read.status, 200);
  const [one] = b.test().cases;
  assert.deepEqual(
    [read.body.commit, read.body.startsAt, read.body.earlierFindings],
    [one.commit, one.start, []],
  );
  assert.equal(read.body.pullRequest, "None yet.");
  const { kind: _, ...unkind } = found("No kind.");
  const { proof: __, ...unproven } = found("No proof.");
  for (const [finding, at] of [
    [unkind, "findings.0.kind"],
    [unproven, "findings.0.proof"],
  ] as const) {
    const { status, body } = await b.review([finding]);
    assert.equal(status, 400);
    assert.equal(body.problems[0].at, at);
  }
  assert.equal(b.projects.assignment(id)!.kinds, undefined);
  const sent = [found("The list is empty.", { proof })];
  assert.equal((await b.review(sent)).status, 200);
  // A retry after a lost answer, and another answer.
  assert.equal((await b.review(sent)).status, 200);
  assert.equal((await b.review([])).status, 409);
  const [stored] = b.test().cases[0].reviews[0].found!;
  assert.match(stored.label, /^f-[a-f0-9]{8}$/);
});

test("The comparison takes each finding once, and only known bugs", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  await b.review([found("The list is empty."), found("Another one.")]);
  await b.next();
  const [first, second] = b
    .test()
    .cases[0].reviews[0].found!.map((f) => f.label);
  const problems = async (body: Parameters<typeof b.compare>[0]) => {
    const answer = await b.compare(body);
    assert.equal(answer.status, 400, JSON.stringify(answer.body));
    return answer.body.problems.map((p: { at: string }) => p.at);
  };
  const row = (...findings: string[]) => ({ findings });
  assert.deepEqual(await problems({ rows: [row(first)] }), ["rows"]);
  assert.deepEqual(await problems({ rows: [row(first, second), row(first)] }), [
    "rows.1.findings.0",
  ]);
  assert.deepEqual(await problems({ rows: [row(first, second, "f-00")] }), [
    "rows.0.findings.2",
  ]);
  assert.deepEqual(
    await problems({ rows: [{ ...row(first, second), bug: "B9" }] }),
    ["rows.0.bug"],
  );
  assert.deepEqual(
    await problems({
      rows: [
        { ...row(first), bug: "B1" },
        { ...row(second), bug: "B1" },
      ],
    }),
    ["rows.1.bug"],
  );
  assert.deepEqual(
    await problems({
      rows: [{ ...row(first, second), bug: "B1" }],
      unread: ["B1", "B7"],
    }),
    ["unread.0", "unread.1"],
  );
  const good = { rows: [{ ...row(first), bug: "B1" }, row(second)] };
  assert.equal((await b.compare(good)).status, 200);
  assert.equal((await b.compare(good)).status, 200);
  await b.next();
  assert.equal(b.test().state.kind, "done");
});

test("The comparison reads comments with a command, and never without an account", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  await b.review([found("The list is empty.")]);
  await b.next();
  const { readCommenter } = b.w.services;
  b.w.services.readCommenter = () => Promise.reject(Error("private"));
  const down = await b.ask(comparisonPath, b.key());
  assert.equal(down.status, 502);
  assert.equal(errorOf(down).includes("private"), false);
  b.w.services.readCommenter = readCommenter;
  const { body } = await b.ask(comparisonPath, b.key());
  assert.match(body.read, /pulls\/110\/comments/);
  assert.match(body.read, /sample-owner/);
  assert.deepEqual(body.bugs, [{ id: "B1", comment: 11001 }]);
});

test("Pull requests where nobody found anything need no comparison", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.next();
  await b.review([]);
  await b.next();
  assert.equal(b.test().state.kind, "done");
  assert.equal(b.launches().length, 1);
  const [{ result }] = (await b.show()).tests;
  assert.deepEqual([result.bugs, result.versions[0].found], [1, 0]);
});

test("A finding that the owner marks is a known bug of each bot", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1 });
  await b.finish();
  const [{ id, result }] = (await b.show()).tests;
  const [{ label, pull }] = result.others;
  const mark = (real: boolean, more = {}) =>
    b.w.post("bug-tests", { type: "mark", id, pull, label, real, ...more });
  assert.equal((await mark(true, { label: "f-00000000" })).status, 409);
  assert.equal((await mark(true)).status, 200);
  const shown = await b.show(uuid(5));
  assert.equal(shown.bugs.length, 11);
  assert.deepEqual(shown.bugs.at(-1)!.findings, [`${id}.${label}`]);
  assert.deepEqual(shown.bugs.at(-1)!.foundBy, [reviewer]);
  // Those of this bot only.
  assert.deepEqual(shown.tests, []);
  assert.equal((await b.show()).tests[0].result.others[0].marked, true);
  await mark(false);
  assert.equal((await b.show()).bugs.length, 10);
});

test("Only a test that ended can be dropped, and a change makes it old", async (t) => {
  const b = await tested(t);
  await b.begin({ pulls: 1, change: b.change() });
  const { id } = b.test();
  const drop = () => b.w.post("bug-tests", { type: "drop", id });
  assert.equal((await drop()).status, 404);
  await b.finish();
  await b.w.post("bots", {
    type: "save",
    bots: [{ ...b.w.bots[1], instructions: "Something else." }],
  });
  assert.equal((await b.show()).tests[0].result.old, true);
  assert.equal((await drop()).status, 200);
  assert.equal((await b.show()).tests[0].dropped, true);
});
