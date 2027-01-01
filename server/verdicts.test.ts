import "../testing/setup.ts";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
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
  reportOf,
  sendsReport,
  mergeable,
  verdictOf,
} from "./final.fixture.ts";
import { approval, approving, plan, readers } from "./designs.fixture.ts";
import { createContext } from "./context.ts";
import { describeReports } from "./reports.ts";
import { describeCheck } from "./verdicts.ts";
import { memory } from "./repositories.fixture.ts";
import { createDucky } from "./server.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { automatic, lead, world } from "./workflows.fixture.ts";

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
    design: "none",
    // The author ended without one, and CI failed, so nobody can be asked.
    reports: [
      {
        ...{ bot: "Bot 1", does: "Finish the work on a pull request" },
        report: "No report",
      },
    ],
    proof: { lines: [] },
    skippedReviewers: [],
  });
  assert.equal(earlierAnswers.length, 1);
  assert.equal(earlierAnswers[0].answer, "back");
  assert.equal(earlierAnswers[0].reason, "Write to <address> again.");
  w.state.githubDown = true;
  const down = await ask(w);
  assert.equal(down.status, 200);
  assert.match(down.body.notRead.join(), /could not read the pull request/);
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
      /^\/api\/(blocked|branch|comparison|compass\/agent|design-check|end|fixes|garden\/agent|judge|lead|lesson|own-bots\/agent|review|review-choice|split|talk|talk\/answers\/:agent)$/.test(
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
  assert.match(prompt, /Run no test, proof, build/);
  assert.doesNotMatch(prompt, /temporary copy/);
  assert.ok(w.state.agents.at(-1)!.path?.endsWith(w.request.requestId));
});

// A check of work whose author sent its report about the first commit.
async function withReport(t: TestContext) {
  const w = await world(t, { ...automatic, review: undefined, final: lead });
  const request = await w.launch();
  await w.observe();
  w.write(request);
  await w.observe();
  const [{ prompt }] = w.state.sent;
  w.openPull(request, mergeable);
  const first = w.state.pull!.headRefOid!;
  const report = reportOf(first);
  assert.equal((await sendsReport(w, prompt, report)).status, 200);
  const tree = join(w.trees, request.requestId);
  const commits = ["Fix the list", "Fix the name"].map((title) =>
    memory.commit(tree, title),
  );
  w.end(w.agent(request.requestId));
  w.openPull(request, mergeable);
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  return Object.assign(w, { commits, first, report, request });
}

test("A report about an older commit names the commits after it", async (t) => {
  const { commits, first, report, ...w } = await withReport(t);
  const { body } = await ask(w);
  const [{ report: said }] = body.reports;
  assert.deepEqual([said.commit, said.ofThisCommit], [first, false]);
  assert.deepEqual(said.checked, report.checked);
  assert.deepEqual(said.commitsAfter, [
    { id: commits[1], title: "Fix the name" },
    { id: commits[0], title: "Fix the list" },
  ]);
  assert.deepEqual(body.notRead, []);
});

test("Many commits after a report are cut with their number, and read once", async (t) => {
  const { commits, first, ...w } = await withReport(t);
  // Another bot reported about the same commit.
  const { git } = w.services;
  const between = t.mock.method(git, "commitsBetween", async () =>
    Array.from({ length: 23 }, (_, i) => ({
      id: commits[0],
      title: "Fix " + i,
    })),
  );
  const ducky = createContext(w.services);
  const { requestId } = checkers(w)[0];
  const key = { runId: w.request.requestId, requestId };
  const run = ducky.workflows.run(key.runId)!;
  const [report] = ducky.local.reports(key.runId);
  const other = { ...report, id: requestId };
  const project = ducky.projects.list()[0];
  const local = { ...ducky.local, reports: () => [report, other] };
  const next = {
    ...run.next,
    review: [{ ...run.next.final!.check, requestId }],
  };
  const reports = await describeReports(
    ...([{ ...ducky, local }, { ...run, next }, project, commits[0]] as const),
  );
  assert.equal(reports.length, 2);
  for (const { report } of reports) {
    assert.ok(report !== "No report" && report.commitsAfter !== "unread");
    assert.equal(report.commitsAfter.length, 20);
    assert.equal(report.olderCommitsNotListed, 3);
  }
  assert.equal(between.mock.callCount(), 1);
  assert.equal(first, report.commit);
});

test("What Ducky cannot read is said, and never looks like nothing", async (t) => {
  const { commits: _, ...w } = await withReport(t);
  const { git } = w.services;
  const failing = (object: object, name: string) => () => {
    const { mock } = t.mock.method(object, name as never, () =>
      Promise.reject(Error("private")),
    );
    return () => mock.restore();
  };
  const id = w.request.requestId;
  const cases: [string, () => () => void, RegExp, (body: any) => void][] = [
    [
      "commits",
      failing(git, "commitsBetween"),
      /could not list the commits after a report/,
      (body) => assert.equal(body.reports[0].report.commitsAfter, "unread"),
    ],
    [
      "reports",
      () => {
        w.sql("UPDATE localReports SET record='[' || record || ']'");
        return () =>
          w.sql(
            "UPDATE localReports SET record=substr(record, 2, length(record) - 2)",
          );
      },
      /could not read the reports/,
      (body) => assert.equal(body.reports, undefined),
    ],
    [
      "comments",
      failing(w.services, "readFindings"),
      /could not read which findings are resolved/,
      () => {},
    ],
  ];
  for (const [name, breaks, said, look] of cases) {
    const restore = breaks();
    const { body, status } = await ask(w);
    restore();
    assert.equal(status, 200, name);
    assert.match(body.notRead.join("\n"), said);
    look(body);
  }
  assert.deepEqual((await ask(w)).body.notRead, []);
  // The same check, where only the table of the designs fails.
  const ducky = createContext(w.services);
  const designs = {
    ...ducky.designs,
    ofWork: () => {
      throw Error("private");
    },
  };
  const requestId = checkers(w)[0].requestId;
  const found = await describeCheck(
    { ...ducky, designs },
    { runId: id, requestId },
  );
  const { design, notRead } = found.body as Record<string, unknown>;
  assert.equal(design, undefined);
  assert.match(
    String(notRead),
    /could not read the design\. Do not take it as/,
  );
});

test("The check gets the design that was approved", async (t) => {
  const s = await approving(t, { settings: { review: undefined } });
  await s.reading();
  await s.answer(approval);
  await s.look();
  assert.equal(s.builds().length, 1);
  assert.match(readers(s)[0].prompt, /Run no test, proof, build/);
  assert.doesNotMatch(readers(s)[0].prompt, /temporary copy/);
  const build = { requestId: s.ids.build } as ApprovedLaunch;
  s.write("");
  s.end(s.agent(s.ids.build));
  s.openPull(build, mergeable);
  s.pass(3);
  await s.look();
  await s.look();
  assert.equal(checkers(s).length, 1, JSON.stringify(await s.run()));
  const { body } = await ask(s);
  assert.deepEqual(body.design, { text: plan() });
});
