import "../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { nameBlanks } from "../shared/branches.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { folder } from "../testing/folder.ts";
import {
  branchesThere,
  chosen,
  lateKey,
  named,
  naming,
  opening,
  sendName,
} from "./branches.fixture.ts";
import {
  findName,
  firstPush,
  giveNameKey,
  keepRenamed,
  withNames,
} from "./branches.ts";
import { type Git } from "./git.ts";
import { memory } from "./repositories.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { type Services } from "./services.ts";
import { type Outcome } from "./sources/roles.ts";
import { openBranches } from "./storage/branches.ts";
import { openStores } from "./storage/index.ts";
import { openProjects } from "./storage/projects.ts";
import { noteOf, review, uuid } from "./workflows.fixture.ts";

const later = "git push origin HEAD:refs/heads/";
const usual = "git push origin HEAD";

test("Only the key of a branch names it, and it opens nothing else", async (t) => {
  const { ask, key, w } = await opening(t);
  for (const wrong of [undefined, "a".repeat(43)])
    assert.equal((await sendName(w, wrong, { name: chosen })).status, 401);
  for (const path of ["/api/snapshot", "/api/review", "/api/blocked"]) {
    const { status } = await fetch(w.page().origin + path, {
      headers: { authorization: "Bearer " + key },
    });
    assert.ok([401, 403].includes(status), path);
  }
  // An answer that it cannot read is no refusal of a name.
  for (const body of [{}, { name: 1 }, { name: chosen, other: 1 }])
    assert.equal((await sendName(w, key, body)).status, 400);
  assert.equal((await ask()).status, 200);
});

for (const tool of ["paseo", "orca"] as const)
  test(`In a project with a rule, the pull request has the name of the bot in ${tool}`, async (t) => {
    const { ask, follows, local, open, push, record, request, w } =
      await opening(t, {}, tool);
    assert.deepEqual(await ask(), {
      status: 200,
      body: { push: chosen, command: firstPush(chosen) },
    });
    assert.equal(await follows(), chosen);
    push();
    w.end(w.agent(request.requestId));
    open();
    await w.observe();
    assert.equal(await w.at(), "waiting review");
    assert.equal((await w.run()).pull!.number, 7);
    assert.deepEqual(record()!.pulls, [7]);
    w.state.listed = true;
    const { names, prs } = await w.read();
    const [pr] = prs;
    assert.deepEqual([pr.branch, pr.remote], [local, chosen]);
    assert.deepEqual(names, [
      { launch: request.requestId, local, remote: chosen },
    ]);
    const agent = (await w.read()).agents.find((a) => a.branch === local)!;
    assert.equal(agent.prNumber, 7);
    assert.deepEqual(await branchesThere(w), [chosen, "main"]);
  });

test("In a project without a rule, everything keeps the name of Ducky", async (t) => {
  const { follows, local, open, push, record, request, w } = await opening(t);
  const before = await follows();
  push(local);
  w.end(w.agent(request.requestId));
  open({}, local);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.equal(record(), undefined);
  assert.equal(await follows(), before);
  assert.deepEqual((await w.read()).names, []);
});

test("A bot that pushed with the usual name keeps it", async (t) => {
  const { ask, local, push, record } = await opening(t);
  push(local);
  const answer = { push: local, command: usual };
  assert.deepEqual((await ask()).body, answer);
  assert.equal(record()!.usual, true);
  assert.deepEqual((await ask("fix/alex/other")).body, answer);
});

test("A refused name can be replaced once, then the usual one stays with its reason", async (t) => {
  const { ask, follows, local, record, request, w } = await opening(t);
  const first = await ask("ducky/total");
  assert.equal(first.status, 409);
  assert.match(first.body.error, /begins like the ones that Ducky/);
  // The page only says it once the branch keeps its usual name.
  assert.deepEqual((await w.read()).names, []);
  const second = await ask("main");
  assert.equal(second.status, 200);
  assert.deepEqual([second.body.push, second.body.command], [local, usual]);
  assert.match(second.body.note, /long-lived/);
  assert.equal(record()!.refused.length, 2);
  assert.doesNotMatch(JSON.stringify(record()), /ducky\/total|"main"/);
  assert.equal(await follows(), "");
  // The owner reads the cause, without the request to the bot.
  assert.match(second.body.note, / Choose one /);
  assert.deepEqual((await w.read()).names, [
    {
      ...{ launch: request.requestId, local },
      refused: "This is the name of a long-lived branch.",
    },
  ]);
  assert.equal((await ask()).body.push, local);
});

test("A name that exists or that another task has is refused", async (t) => {
  const { ask, w } = await opening(t);
  memory.branch(w.github, "fix/alex/there");
  const { error } = (await ask("Fix/alex/THERE")).body;
  assert.match(error, /already exists/);
  assert.equal((await ask()).status, 200);
  const request = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(request);
  await w.observe();
  const other = naming(w, request, w.state.sent.at(-1)!.prompt);
  assert.notEqual(other.key, undefined);
  const refused = await other.ask();
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /Another task/);
  // The folder of a branch cannot be a branch.
  assert.match((await other.ask("fix/alex")).body.note, /Another task|exists/);
});

test("A task of another repository can have the same name", async (t) => {
  const { ask, request, w } = await opening(t);
  const stores = openStores(w.dbPath);
  t.after(() => stores.close());
  stores.branches.save({
    ...{ launch: uuid(90), sourceId: "/other", repository: "example/other" },
    ...{ local: "ducky/" + uuid(90), remote: chosen, refused: [], pulls: [] },
    at: new Date().toISOString(),
  });
  assert.equal((await ask()).body.push, chosen);
  assert.equal(stores.branches.of(request.requestId)!.remote, chosen);
  // The page shows only those of its projects.
  assert.deepEqual(
    (await w.read()).names!.map((n) => n.launch),
    [request.requestId],
  );
});

test("Two tasks that ask at once do not get the same name", async (t) => {
  const { ask, w } = await opening(t);
  const request = await w.launch(w.approved({ taskId: "example/app#2" }));
  w.write(request);
  await w.observe();
  const other = naming(w, request, w.state.sent.at(-1)!.prompt);
  const both = await Promise.all([ask(), other.ask()]);
  assert.deepEqual(both.map((a) => a.status).sort(), [200, 409]);
});

test("When somebody makes the branch after the answer, the bot gets another one", async (t) => {
  const { ask, follows, record, w } = await opening(t);
  await ask();
  memory.branch(w.github, chosen, "main");
  const theirs = memory.id(w.github, chosen);
  const again = await ask();
  assert.equal(again.status, 409);
  assert.equal(record()!.remote, undefined);
  assert.equal(await follows(), "");
  const next = "fix/alex/round-sum";
  assert.deepEqual((await ask(next)).body, {
    ...{ push: next, command: firstPush(next) },
  });
  assert.equal(await follows(), next);
  assert.equal(memory.id(w.github, chosen), theirs);
});

test("A branch with the own commits of somebody else is not taken either", async (t) => {
  const { ask, record, w } = await opening(t);
  await ask();
  memory.branch(w.github, chosen, "main");
  const theirs = memory.commitOn(w.github, "main", "Theirs");
  memory.setRef(w.github, "refs/heads/" + chosen, theirs);
  assert.equal((await ask()).status, 409);
  assert.equal(record()!.remote, undefined);
});

test("A branch keeps its name when the usual one is there too", async (t) => {
  const { ask, local, push } = await opening(t);
  await ask();
  push();
  push(local);
  assert.equal((await ask()).body.push, chosen);
});

test("With its pull request open, the branch stays its own after a commit from elsewhere", async (t) => {
  const { ask, w } = await named(t);
  const elsewhere = memory.commitOn(w.github, chosen, "From another computer");
  memory.setRef(w.github, "refs/heads/" + chosen, elsewhere);
  assert.deepEqual((await ask()).body, {
    ...{ push: chosen, command: later + chosen },
  });
});

test("Before the pull request, a commit on top from a robot takes no name back", async (t) => {
  const { ask, push, record, w } = await opening(t);
  await ask();
  push();
  const robot = memory.commitOn(w.github, chosen, "From a robot");
  memory.setRef(w.github, "refs/heads/" + chosen, robot);
  assert.deepEqual((await ask()).body, {
    ...{ push: chosen, command: later + chosen },
  });
  assert.equal(record()!.remote, chosen);
  // Without a default branch, a shared commit can be anything.
  const { defaultBranch } = memory.git;
  t.after(() => void (memory.git.defaultBranch = defaultBranch));
  memory.git.defaultBranch = async () => null;
  assert.equal((await ask()).status, 409);
});

test("A pull request with a commit on top from a robot is the one of the task", async (t) => {
  const { ask, open, push, record, request, w } = await opening(t);
  await ask();
  push();
  const robot = memory.commitOn(w.github, chosen, "From a robot");
  memory.setRef(w.github, "refs/heads/" + chosen, robot);
  w.end(w.agent(request.requestId));
  open({ headRefOid: robot });
  await w.observe();
  assert.equal((await w.run()).pull?.number, 7);
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual(record()!.pulls, [7]);
});

test("After a name was taken back, two refusals leave Git with no other name", async (t) => {
  const { ask, follows, local, record, w } = await opening(t);
  await ask();
  memory.branch(w.github, chosen, "main");
  assert.equal((await ask()).status, 409);
  assert.equal((await ask()).body.push, local);
  assert.equal(await follows(), "");
  assert.deepEqual([record()!.usual, record()!.remote], [true, undefined]);
});

test("A failure of Git or of the service counts no refusal and saves nothing", async (t) => {
  const { ask, record, w } = await opening(t);
  for (const question of ["remoteBranches", "unfollow", "follow"] as const) {
    const answers = memory.fail("slow", question);
    t.after(answers);
    // One that is refused too, except where it is accepted first.
    for (const name of question === "follow" ? [chosen] : [chosen, "main"])
      assert.equal((await ask(name)).status, 502, question);
    assert.equal(record(), undefined, question);
    answers();
  }
  assert.equal((await ask()).status, 200);
  // The name is taken since, but Git still follows it.
  memory.branch(w.github, chosen, "main");
  const answers = memory.fail("slow", "unfollow");
  t.after(answers);
  assert.equal((await ask()).status, 502);
  assert.deepEqual([record()!.remote, record()!.refused], [chosen, []]);
  answers();
  assert.equal((await ask("fix/alex/round-sum")).status, 200);
});

test("One name, one branch and one pull request, whenever Ducky stops", async (t) => {
  const { ask, follows, open, push, record, request, w } = await opening(t);
  // It stopped after Git followed the name, before it saved it.
  await memory.git.follow(w.root, w.branchOf(request), chosen);
  await w.restart();
  assert.equal((await ask("main")).status, 409);
  assert.equal(await follows(), "");
  const first = { push: chosen, command: firstPush(chosen) };
  assert.deepEqual((await ask()).body, first);
  // The answer was lost, and Git lost its setting.
  await memory.git.unfollow(w.root, w.branchOf(request));
  await w.restart();
  assert.deepEqual((await ask("fix/alex/other")).body, first);
  assert.equal(await follows(), chosen);
  push();
  await w.restart();
  const pushed = { push: chosen, command: later + chosen };
  assert.deepEqual((await ask()).body, pushed);
  w.end(w.agent(request.requestId));
  open();
  await w.restart();
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual((await ask()).body, pushed);
  await w.restart();
  await w.observe();
  assert.equal(record()!.remote, chosen);
  assert.equal(w.state.sent.length, 1);
  assert.deepEqual(await branchesThere(w), [chosen, "main"]);
});

test("A worktree on another branch gets no name", async (t) => {
  const { ask, record, request, w } = await opening(t);
  memory.renameBranch(join(w.trees, request.requestId), "elsewhere");
  const { status, body } = await ask();
  assert.equal(status, 409);
  assert.match(body.error, /not on the branch of its work/);
  assert.equal(record(), undefined);
});

test("A pull request of somebody else with this name is not the one of the task", async (t) => {
  const { ask, open, push, record, request, w } = await opening(t);
  await ask();
  w.end(w.agent(request.requestId));
  const theirs = memory.commitOn(w.root, "origin/main", "Theirs");
  for (const change of [
    { headRefOid: theirs },
    { branch: chosen + "-2" },
  ] as Partial<PR>[]) {
    open(change);
    await w.observe();
    assert.equal((await w.run()).pull, undefined);
    assert.equal(w.state.started.length, 1);
  }
  assert.deepEqual(record()!.pulls, []);
  w.pass(2);
  push();
  open();
  await w.observe();
  assert.equal((await w.run()).pull?.number, 7);
});

test("Without an answer about the commit, the run waits and never says that there is none", async (t) => {
  const { ask, open, record, request, w } = await opening(t);
  await ask();
  w.end(w.agent(request.requestId));
  open();
  const { readMergeFacts } = w.services;
  w.services.readMergeFacts = () => Promise.reject(Error("private"));
  await w.observe();
  assert.doesNotMatch(await noteOf(w), /opened no pull request/);
  assert.notEqual(await noteOf(w), "");
  assert.equal(w.state.started.length, 1);
  w.services.readMergeFacts = readMergeFacts;
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual(record()!.pulls, [7]);
});

test("Git that does not answer proves nothing", async (t) => {
  const { ask, open, request, w } = await opening(t);
  await ask();
  w.end(w.agent(request.requestId));
  open();
  const answers = memory.fail("slow", "contains", "refs");
  t.after(answers);
  await w.observe();
  assert.equal((await w.run()).pull, undefined);
  answers();
  // Nothing was remembered, so it needs no minute.
  await w.observe();
  assert.equal(await w.at(), "waiting review");
});

test("The task follows its pull request to another name on the service", async (t) => {
  const { follows, local, record, w, request } = await named(t);
  const now = "fix/alex/sum";
  w.pull({ branch: now });
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  assert.deepEqual([record()!.remote, record()!.local], [now, local]);
  assert.equal(await follows(), now);
  w.pull({ branch: local });
  await w.observe();
  assert.deepEqual([record()!.remote, record()!.usual], [undefined, true]);
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
});

test("A rename that closes the pull request opens no second one", async (t) => {
  const { w } = await named(t);
  w.pull({ branch: "fix/alex/sum" });
  w.state.pullState = "CLOSED";
  await w.observe();
  w.pass(3);
  await w.observe();
  assert.equal((await w.run()).pull!.number, 7);
  assert.equal(w.state.sent.length, 1);
  assert.equal(w.state.started.length, 2);
});

test("Work that ends leaves its key without use", async (t) => {
  const { ask, w } = await opening(t);
  w.sql("UPDATE assignments SET record=json_set(record,'$.status','failed')");
  assert.equal((await ask()).status, 401);
});

test("The key ends with the work, and Open PR gives one that works after it", async (t) => {
  const { ask, record, request, w } = await opening(t);
  w.end(w.agent(request.requestId));
  for (const type of ["stop", "dismiss"])
    await w.post("workflows", { type, id: request.requestId });
  assert.equal((await ask()).status, 401);
  assert.equal(record(), undefined);
  const key = lateKey(t, w, request);
  assert.equal((await sendName(w, key, { name: chosen })).status, 200);
});

test("Each way in which work ends also ends its key", () => {
  type Works = Parameters<typeof findName>[0];
  const branches = openBranches(join(folder("keys"), "db.sqlite"));
  const works = (run?: object, talk?: object, ending?: object) =>
    ({
      branches,
      projects: { assignment: () => ({ status: "started" }) },
      workflows: { run: () => run },
      talks: { last: () => talk },
      completions: { get: () => ending },
    }) as unknown as Works;
  const goesOn = works({ state: { kind: "stopped" } }, {}, { events: [] });
  const key = giveNameKey(goesOn, "", uuid(1), nameBlanks.key);
  assert.equal(findName(goesOn, key), uuid(1));
  for (const over of [
    works({ state: { kind: "ready" }, dismissed: true }),
    works({ state: { kind: "stopped", closed: true } }),
    works(undefined, { merged: true }),
    works(undefined, undefined, { events: [{ kind: "over" }] }),
  ])
    assert.equal(findName(over, key), undefined);
});

// The reads alone, with a service that has these pull requests.
const own = "a".repeat(40);
const theirs = "b".repeat(40);
const repository = "example/app";

function reads(more: Partial<Services> = {}) {
  const branches = openBranches(join(folder("names"), "db.sqlite"));
  const projects = openProjects(":memory:");
  const launch = uuid(1);
  const local = "ducky/" + launch;
  branches.save({
    ...{ launch, sourceId: "/app", repository, local, remote: chosen },
    ...{ refused: [], pulls: [], at: new Date().toISOString() },
  });
  const asked: unknown[] = [];
  const followed: string[] = [];
  const git = {
    contains: async (_: string, branch: string, commit: string) =>
      branch === local && commit === own,
    refs: async () => new Map(),
    defaultBranch: async () => "origin/main",
    remoteBranches: async () => new Map(),
    follow: async (_: string, __: string, name: string) =>
      void followed.push(name),
  };
  const given: Services = {
    ...fakeServices,
    readMergeFacts: async (_, number) => {
      asked.push(number);
      return { head: number === 7 ? own : theirs } as Awaited<
        ReturnType<Services["readMergeFacts"]>
      >;
    },
    ...more,
  };
  const services: Services = Object.create(
    given,
    withNames(given, { branches, projects }, () => git as unknown as Git),
  );
  return {
    ...{ asked, branches, followed, given, git, launch, local, projects },
    services,
  };
}

const pr = (number: number, change: Partial<PR> = {}): PR => ({
  ...{ number, title: "Change", branch: chosen, review: "unknown" as const },
  ...{ url: `https://github.com/${repository}/pull/${number}`, draft: false },
  ...{ isCrossRepository: false, headRefOid: own },
  ...change,
});

const outcome = (number: number): Outcome => ({
  ...{ number, title: "Change", state: "OPEN" as const },
  ...{ url: pr(number).url, isCrossRepository: false },
});

test("Only its own pull request gets the name of this Mac", async () => {
  const elsewhere = "https://github.com/example/other/pull/7";
  const prs = [
    pr(7),
    pr(8, { headRefOid: theirs }),
    pr(9, { isCrossRepository: true }),
    pr(10, { branch: chosen + "-2" }),
    pr(11, { url: elsewhere }),
  ];
  const { branches, launch, local, services } = reads({
    readOpenPRs: async () => structuredClone(prs),
  });
  const found = await services.readOpenPRs(repository);
  assert.deepEqual(found, [
    { ...prs[0], branch: local, remote: chosen },
    ...prs.slice(1),
  ]);
  assert.deepEqual(branches.of(launch)!.pulls, [7]);
  // Once proven, its number is enough, also after a push from elsewhere.
  prs[0].headRefOid = theirs;
  assert.equal((await services.readOpenPRs(repository))[0].branch, local);
});

test("A new commit is a new question about a pull request", async () => {
  const listed = [pr(8, { headRefOid: theirs })];
  const { local, services } = reads({
    readOpenPRs: async () => structuredClone(listed),
  });
  assert.equal((await services.readOpenPRs(repository))[0].branch, chosen);
  listed[0].headRefOid = own;
  assert.equal((await services.readOpenPRs(repository))[0].branch, local);
});

test("A branch without any common commit is the one of somebody else", async () => {
  const { git, services } = reads({
    readOpenPRs: async () => [pr(8, { headRefOid: theirs })],
  });
  Object.assign(git, {
    remoteBranches: async () => new Map([[chosen, theirs]]),
    fetchBranch: async () => {},
    mergeBase: () => Promise.reject(Error("private")),
    beyondRef: () => Promise.reject(Error("private")),
  });
  assert.equal((await services.readOpenPRs(repository))[0].branch, chosen);
});

test("With its usual name back, a pull request has only this one", async () => {
  const shown = pr(7, { branch: "ducky/" + uuid(1) });
  const { branches, launch, services } = reads({
    readOpenPR: async () => shown,
  });
  branches.bind(launch, 7);
  assert.deepEqual(await services.readOpenPR(repository, 7), shown);
  assert.equal(branches.of(launch)!.remote, undefined);
});

test("A followed pull request stays known, whatever its commit is", async () => {
  const { branches, git, launch, projects } = reads();
  const shown = pr(7, { branch: "fix/alex/sum", headRefOid: theirs });
  await keepRenamed(
    ...([{ branches, projects }, git as unknown as Git] as const),
    ...([branches.of(launch)!, shown] as const),
  );
  assert.deepEqual(branches.of(launch)!.pulls, [7]);
});

test("Only a new name of its own branch is followed", async () => {
  let shown = pr(7);
  const { branches, followed, launch, services } = reads({
    readOpenPR: async () => shown,
  });
  branches.bind(launch, 7);
  await services.readOpenPR(repository, 7);
  shown = pr(7, { branch: "fix/alex/sum", isCrossRepository: true });
  assert.deepEqual(await services.readOpenPR(repository, 7), shown);
  assert.deepEqual(followed, []);
  assert.equal(branches.of(launch)!.remote, chosen);
});

test("Every name of the branch finds each pull request once, under the name that was asked", async () => {
  const outcomes: Record<string, Outcome[]> = {
    [chosen]: [outcome(7), outcome(8)],
    other: [outcome(12)],
  };
  const seen: unknown[] = [];
  const wanted: unknown[] = [];
  const { asked, branches, launch, local, services } = reads({
    readOutcomes(_, items, late) {
      seen.push(late);
      wanted.push(...items);
      return new Map(
        items.map((item) => [item, Promise.resolve(outcomes[item] ?? [])]),
      );
    },
  });
  outcomes[local] = [outcome(6)];
  const numbers = async (item: string | number) => {
    wanted.length = 0;
    const found = services.readOutcomes(
      "Example/App",
      [item, "other"],
      "fresh",
    );
    assert.deepEqual([...found.keys()], [item, "other"]);
    return (await found.get(item)!).map((p) => p.number).sort();
  };
  assert.deepEqual(await numbers(local), [6, 7]);
  assert.deepEqual(wanted, [chosen, local, "other"]);
  // With a known pull request, one question is enough.
  for (const item of [local, chosen, "ducky/" + launch]) {
    assert.deepEqual(await numbers(item), [7], item);
    assert.deepEqual(wanted, [chosen, "other"]);
  }
  // One that had another name on the service is asked by its number.
  branches.bind(launch, 5);
  outcomes[5] = [outcome(5)];
  assert.deepEqual(await numbers(local), [5, 7]);
  assert.deepEqual(wanted, [chosen, "other", 5]);
  assert.deepEqual(await numbers(12), []);
  assert.ok(seen.every((late) => late === "fresh"));
  // One of somebody else is not asked about again for a minute.
  assert.deepEqual(asked, [7, 8]);
});

test("An answer that fails and that nobody waits for stops nothing", async () => {
  const { local, services } = reads({
    readOutcomes(_, wanted) {
      const failed = Promise.reject(Error("private"));
      failed.catch(() => {});
      return new Map(wanted.map((item) => [item, failed]));
    },
  });
  const found = services.readOutcomes(repository, [local]);
  // An error that nobody caught fails the test here.
  await new Promise(setImmediate);
  await assert.rejects(found.get(local)!);
});

test("The other questions use the name of the service, and answer with the one of this Mac", async () => {
  const seen: string[] = [];
  const known = { ...outcome(7), headRefOid: own };
  let number = 7;
  const { asked, local, services } = reads({
    readBranch: async (_, branch) => {
      seen.push(branch);
      return { pushed: true, prNumber: number };
    },
    readBranchPRs: async (_, branch) => {
      seen.push(branch);
      return [pr(7).url, pr(8).url];
    },
    readPublished: async (_, { branches }) => {
      seen.push(...branches);
      return {
        ...{ heads: new Map(), pushed: new Set() },
        branches: new Map(
          branches.map((name) => [
            name,
            [known, { ...outcome(9), headRefOid: theirs }],
          ]),
        ),
      };
    },
  });
  assert.equal((await services.readBranch(repository, local, own)).prNumber, 7);
  assert.deepEqual(await services.readBranchPRs(repository, local), [
    pr(7).url,
  ]);
  number = 8;
  assert.deepEqual(await services.readBranch(repository, local, own), {
    ...{ pushed: true, prNumber: undefined },
  });
  asked.length = 0;
  const { branches } = await services.readPublished(repository, {
    ...{ heads: [], pushes: [], branches: [local] },
  } as Parameters<Services["readPublished"]>[1]);
  // Not the one of somebody else. The answer has its commit already.
  assert.deepEqual(asked, []);
  assert.deepEqual([...branches], [[local, [known]]]);
  assert.deepEqual([...new Set(seen)], [chosen]);
});

test("A proof that fails is no answer, but hides no project of the page", async () => {
  const refuse = () => Promise.reject(Error("private"));
  const { git, services } = reads({
    readMergeFacts: refuse,
    readBranch: async () => ({ pushed: true, prNumber: 7 }),
    readOpenPRs: async () => [pr(7)],
    readSources: async () => ({ tasks: [], prs: [pr(7)], errors: {} }),
  });
  await assert.rejects(services.readBranch(repository, chosen, own));
  Object.assign(git, { contains: async () => false, refs: refuse });
  await assert.rejects(services.readOpenPRs(repository));
  const { prs } = await services.readSources([], undefined, []);
  assert.deepEqual(prs, [pr(7)]);
});

test("While Git cannot follow a new name, the old one stays and the pull request is still found", async () => {
  const now = "fix/alex/sum";
  const { branches, followed, git, launch, local, services } = reads({
    readOpenPR: async () => pr(7, { branch: now }),
  });
  branches.bind(launch, 7);
  const { follow } = git;
  git.follow = () => Promise.reject(Error("private"));
  const shown = { ...pr(7), branch: local, remote: now };
  assert.deepEqual(await services.readOpenPR(repository, 7), shown);
  assert.equal(branches.of(launch)!.remote, chosen);
  git.follow = follow;
  assert.deepEqual(await services.readOpenPR(repository, 7), shown);
  assert.equal(branches.of(launch)!.remote, now);
  assert.deepEqual(followed, [now]);
});

test("One look at the names is enough for a whole list", async () => {
  const prs = Array.from({ length: 50 }, (_, i) => pr(20 + i, { branch: "x" }));
  const { branches, services } = reads({
    readOpenPRs: async () => prs,
    readOutcomes: () => new Map(),
    readSources: async () => ({ tasks: [], prs, errors: {} }),
  });
  const { list } = branches;
  let looks = 0;
  branches.list = () => (looks++, list());
  await services.readOpenPRs(repository);
  assert.equal(looks, 1);
  await services.readSources([], undefined, []);
  assert.equal(looks, 2);
  services.readOutcomes(repository, ["x", "y", "z"]);
  assert.equal(looks, 3);
});

test("The lists get both names of a branch", async () => {
  const seen: string[][] = [];
  const { local, services } = reads({
    readSources: async (_, hints) => {
      seen.push(hints!.branches);
      return { tasks: [], prs: [], errors: {} };
    },
  });
  for (const branches of [[local], ["other"]])
    await services.readSources([], { prNumbers: [], prUrls: [], branches }, []);
  assert.deepEqual(seen, [[local, chosen], ["other"]]);
});
