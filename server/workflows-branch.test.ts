import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchBranch } from "../shared/launch.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import {
  answer,
  back,
  checkers,
  lastState,
  merge,
  mergeable,
  setMerger,
} from "./final.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import {
  automatic,
  lead,
  noteOf,
  reasonOf,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

// A tool can add a number to the branch that Ducky asked for, when this name is taken.

const base = "c".repeat(40);

const treeOf = (w: World, { requestId }: ApprovedLaunch) =>
  join(w.trees, requestId);

const resume = async (w: World) => {
  const { id } = await w.run();
  const { status } = await w.post("workflows", { type: "resume", id });
  assert.equal(status, 200);
  await w.observe();
};

// The author wrote the code on a branch with a number.
async function numbered(
  t: TestContext,
  settings: Partial<Workflow> = {},
  tool: OrchestratorId = "orca",
) {
  const w = await world(t, { ...automatic, ...settings }, tool);
  w.state.suffix = "-2";
  const request = await w.launch();
  w.state.suffix = "";
  w.write(request);
  const branch = launchBranch(request.requestId) + "-2";
  assert.equal(memory.branchOf(treeOf(w, request)), branch);
  return { w, request, branch };
}

// Until the reviewers work on its pull request.
async function reviewing(
  t: TestContext,
  settings: Partial<Workflow> = {},
  tool?: OrchestratorId,
  pull: Partial<PR> = {},
) {
  const found = await numbered(t, settings, tool);
  const { w, request } = found;
  await w.observe();
  assert.equal(await w.at(), "waiting open");
  w.end(w.agent(request.requestId));
  w.openPull(request, pull);
  await w.observe();
  assert.equal(await w.at(), "waiting review");
  return found;
}

async function ready(t: TestContext, settings: Partial<Workflow> = {}) {
  const found = await reviewing(t, settings, undefined, {
    ...{ conflicts: false, baseRefOid: base, intoDefault: true, mine: true },
  });
  const { w, request } = found;
  w.state.listed = true;
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "ready");
  return found;
}

// Every branch of the workflow that a prompt names.
const branchesIn = (prompt: string) => [
  ...new Set(prompt.match(/ducky\/[\w-]+/g)),
];

function storedSteps(w: World) {
  const db = new DatabaseSync(w.dbPath, { readOnly: true });
  const row = db.prepare("SELECT record FROM workflowRuns").get()!;
  db.close();
  return JSON.parse(String(row.record)).next;
}

const push = (w: World) =>
  w.pull({ headRefOid: memory.commitOn(w.root, w.state.pull!.branch, "Fix") });

for (const tool of ["orca", "paseo"] as const)
  test(`A workflow follows a branch with a number from the code to the fix by its author in ${tool}`, async (t) => {
    const { w, request, branch } = await numbered(t, {}, tool);
    await w.observe();
    assert.equal(await w.at(), "waiting open");
    assert.equal(w.state.sent.length, 1);
    assert.deepEqual(branchesIn(w.state.sent[0].prompt), [branch]);

    w.end(w.agent(request.requestId));
    w.openPull(request);
    assert.equal(w.state.pull!.branch, branch);
    w.state.threads = [thread(501)];
    await w.observe();
    assert.equal(await w.at(), "waiting review");
    const { requestId } = request.workflow!.review![0];
    const { assignments } = await w.read();
    const reviewer = assignments!.find((a) => a.requestId === requestId)!;
    // It shares the worktree of the author.
    assert.equal(reviewer.worktreeId, treeOf(w, request));
    assert.doesNotMatch(
      w.state.started[1].prompt,
      new RegExp(launchBranch(request.requestId) + "(?!-2)"),
    );

    w.end(review(request));
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "waiting fix");
    assert.equal(w.state.sent[1].id, w.agent(request.requestId));
    assert.deepEqual(branchesIn(w.state.sent[1].prompt), [branch]);

    push(w);
    w.state.threads = [thread(501, { resolved: true })];
    w.end(w.agent(request.requestId));
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "ready");
    // What the owner approved stays as it was.
    assert.deepEqual(
      storedSteps(w),
      JSON.parse(JSON.stringify(request.workflow)),
    );
    w.state.pullState = "MERGED";
    await w.observe();
    assert.ok((await w.run()).dismissed);
  });

test("A bot that fixes the findings goes on with a branch with a number", async (t) => {
  const { w, request } = await reviewing(t, { fix: uuid(3) });
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  assert.equal(
    w.state.started.at(-1)!.requestId,
    request.workflow!.fix!.requestId,
  );
});

for (const by of ["author", uuid(4)])
  test(`The conflicts of a branch with a number are solved by ${by === "author" ? by : "a bot"}`, async (t) => {
    const { w, request, branch } = await ready(t, { conflicts: by });
    const [first] = request.workflow!.conflicts!.requestIds;
    w.pull({ conflicts: true });
    await w.observe();
    assert.equal(await w.at(), "waiting conflicts");
    const { prompt } = (by === "author" ? w.state.sent : w.state.started).at(
      -1,
    )!;
    assert.match(prompt, /merge the latest `origin\/main`/);
    assert.deepEqual(branchesIn(prompt), [branch]);
    push(w);
    w.pull({ conflicts: false });
    w.end(w.agent(by === "author" ? request.requestId : first));
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "ready");
  });

// A branch with a number, whose pull request only needs the final check.
async function checked(t: TestContext, settings: Partial<Workflow> = {}) {
  const found = await numbered(t, {
    ...{ review: undefined, final: lead, ...settings },
  });
  const { w, request } = found;
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(w, "lead");
  w.openPull(request, mergeable);
  // Its conversation starts before the first message.
  await w.observe();
  await w.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  return found;
}

for (const by of ["the author", "a bot"])
  test(`The final check of a branch with a number sends work back to ${by}, and Ducky merges it`, async (t) => {
    const { w, request, branch } = await checked(
      t,
      by === "a bot" ? { fix: uuid(3) } : {},
    );
    for (const name of branchesIn(checkers(w)[0].prompt))
      assert.equal(name, branch);
    await answer(w, back);
    await w.observe();
    const { prompt } = (by === "a bot" ? w.state.started : w.state.sent).at(
      -1,
    )!;
    assert.match(prompt, /final check says:/);
    assert.deepEqual(branchesIn(prompt), [branch]);
    push(w);
    w.pass(2);
    w.end(
      by === "a bot"
        ? w.agent(w.state.started.at(-1)!.requestId)
        : w.agent(request.requestId),
    );
    await w.observe();
    assert.equal(checkers(w).length, 2);
    await answer(w, merge);
    await w.observe();
    assert.equal(w.state.merges.length, 1);
    assert.equal(await lastState(w), "merged");
  });

test("Ducky does not merge while another agent works on a branch with a number", async (t) => {
  const { w, request } = await checked(t);
  await answer(w, merge);
  const path = treeOf(w, request);
  w.state.agents.push({
    ...{ id: "stranger", tool: "orca", provider: "codex", title: "Other" },
    ...{ parsableTitle: "", status: "running", unread: false, reusable: true },
    ...{ updatedAt: new Date().toISOString(), cwd: path, path },
  });
  await w.observe();
  assert.deepEqual(w.state.merges, []);
  assert.match(await noteOf(w), /works on the branch/);
  w.set("stranger", { status: "done" });
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

const twoNames = (asked: string) =>
  new RegExp(`${asked} and ${asked}-2\\..*Resume`);

test("Two branches for one launch stop its workflow, until the owner removes the wrong one", async (t) => {
  const { w, request, branch } = await numbered(t);
  const asked = launchBranch(request.requestId);
  memory.branch(w.root, asked, "origin/main");
  await w.observe();
  assert.match(await reasonOf(w), twoNames(asked));
  assert.equal(w.state.sent.length, 0);
  await resume(w);
  assert.match(await reasonOf(w), twoNames(asked));
  memory.deleteRef(w.root, "refs/heads/" + asked);
  await resume(w);
  assert.equal(await w.at(), "waiting open");
  assert.deepEqual(branchesIn(w.state.sent[0].prompt), [branch]);
});

test("A second branch also stops a workflow with a pull request, unless it was merged", async (t) => {
  const { w, request } = await reviewing(t, { fix: "author" });
  const asked = launchBranch(request.requestId);
  memory.branch(w.root, asked, "origin/main");
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.equal(await w.at(), "stopped review");
  assert.match(await reasonOf(w), twoNames(asked));
  assert.equal(w.state.sent.length, 1);
  w.state.pullState = "MERGED";
  await resume(w);
  const run = await w.run();
  assert.ok(run.dismissed && run.state.kind === "stopped");
  assert.equal(run.state.reason, "The pull request was merged.");
});

test("A branch that only looks like the one of a launch changes nothing", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  const asked = launchBranch(request.requestId);
  for (const name of [
    ...[asked + "-2-fix", asked + "-x", asked + "x", asked + "-"],
    // Another launch.
    ...[launchBranch(uuid(98)), launchBranch(uuid(98)) + "-2"],
  ])
    memory.branch(w.root, name, "origin/main");
  await w.observe();
  assert.equal(await w.at(), "waiting open");
  assert.deepEqual(branchesIn(w.state.sent[0].prompt), [asked]);
});

test("The known pull request of a task can get another branch name, and never comes from a fork", async (t) => {
  for (const branch of [
    (asked: string) => asked + "-2-fix",
    () => launchBranch(uuid(98)) + "-2",
  ]) {
    const { w, request } = await reviewing(t);
    const { branch: own } = w.state.pull!;
    // Its number is known, so only the name of its branch changed there.
    w.pull({ branch: branch(launchBranch(request.requestId)) });
    w.end(review(request));
    await w.observe();
    assert.equal(await noteOf(w), "");
    w.pull({ branch: own, isCrossRepository: true });
    await w.observe();
    assert.match(await noteOf(w), /cannot check GitHub/);
    w.pull({ isCrossRepository: false });
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "ready");
    t.mock.timers.reset();
  }
});

test("A branch with a number that somebody else made is not taken", async (t) => {
  const w = await world(t, { ...automatic, openPR: false });
  const request = await w.launch();
  w.write(request);
  const branch = launchBranch(request.requestId) + "-2";
  // The author moved to its own branch, and this one comes from elsewhere.
  memory.renameBranch(treeOf(w, request), "elsewhere");
  memory.branch(w.root, branch, "origin/main");
  w.openPull(
    { ...request, requestId: request.requestId + "-2" },
    { headRefOid: "d".repeat(40) },
  );
  assert.equal(w.state.pull!.branch, branch);
  await w.observe();
  assert.match(await noteOf(w), /Choose Open PR/);
  assert.equal((await w.run()).pull, undefined);
  assert.equal(w.state.started.length, 1);
});

test("A branch with a number whose worktree is gone still leads to its pull request", async (t) => {
  const { w, request } = await numbered(t, { openPR: false });
  w.openPull(request);
  memory.removeWorktree(w.root, treeOf(w, request));
  await w.observe();
  assert.equal(await w.at(), "waiting review");
});

test("A branch that is renamed during the reviews stops the workflow", async (t) => {
  for (const suffix of ["", "-2"]) {
    const w = await world(t, automatic);
    w.state.suffix = suffix;
    const request = await w.reviewing();
    w.state.suffix = "";
    const asked = launchBranch(request.requestId);
    const now = suffix ? asked : asked + "-2";
    memory.renameBranch(treeOf(w, request), now);
    w.state.threads = [thread(501)];
    w.end(review(request));
    w.pass(3);
    await w.observe();
    assert.equal(await w.at(), "stopped review");
    assert.ok((await reasonOf(w)).includes(`It is on the branch ${now}.`));
    assert.equal(w.state.sent.length, 1);
    memory.renameBranch(treeOf(w, request), asked + suffix);
    await resume(w);
    assert.equal(await w.at(), "waiting fix");
    t.mock.timers.reset();
  }
});

test("A workflow that stopped because of the number goes on after Resume", async (t) => {
  const w = await world(t, automatic, "orca");
  const request = await w.launch();
  w.write(request);
  const tree = treeOf(w, request);
  memory.renameBranch(tree, "elsewhere");
  await w.observe();
  // What an older version said about the number.
  assert.match(await reasonOf(w), /The branch or its pull request changed/);
  assert.equal(w.state.sent.length, 0);
  const branch = launchBranch(request.requestId) + "-2";
  memory.renameBranch(tree, branch);
  await w.observe();
  assert.equal(await w.at(), "stopped open");
  await resume(w);
  assert.equal(await w.at(), "waiting open");
  assert.deepEqual(branchesIn(w.state.sent[0].prompt), [branch]);
});

test("A workflow that stopped needs nobody after the merge of a branch with a number", async (t) => {
  const { w, request, branch } = await numbered(t);
  const asked = launchBranch(request.requestId);
  memory.branch(w.root, asked, "origin/main");
  await w.observe();
  assert.match(await reasonOf(w), twoNames(asked));
  w.openPull(request, { branch: asked });
  w.state.pullState = "MERGED";
  // Nobody can tell yet which of the two has its work.
  await w.observe();
  assert.ok(!(await w.run()).dismissed);
  memory.deleteRef(w.root, "refs/heads/" + asked);
  await w.observe();
  assert.ok(!(await w.run()).dismissed);
  w.pull({ branch });
  await w.observe();
  assert.ok((await w.run()).dismissed);
});

for (const question of ["branchesOf", "worktrees"] as const)
  test(`A workflow waits while Git does not answer about ${question}`, async (t) => {
    const { w } = await numbered(t);
    const answers = memory.fail("slow", question);
    t.after(answers);
    await w.observe();
    assert.match(await noteOf(w), /^Ducky cannot check Git\.$/);
    assert.equal(w.state.sent.length, 0);
    answers();
    await w.observe();
    assert.equal(await w.at(), "waiting open");
    assert.equal(w.state.sent.length, 1);
  });

test("A task that is ready stays ready while Git does not answer", async (t) => {
  const { w } = await ready(t, { conflicts: uuid(4) });
  w.pull({ conflicts: true });
  const before = w.state.started.length;
  const answers = memory.fail("slow", "branchesOf");
  t.after(answers);
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.equal(w.state.started.length, before);
  answers();
  await w.observe();
  assert.equal(await w.at(), "waiting conflicts");
});

test("A bot that already has a branch with a number is not started again", async (t) => {
  const { w, request } = await reviewing(t, { fix: uuid(3) });
  const { requestId } = request.workflow!.fix!;
  memory.branch(w.root, launchBranch(requestId) + "-3", "origin/main");
  w.state.threads = [thread(501)];
  w.end(review(request));
  w.pass(3);
  await w.observe();
  assert.match(await reasonOf(w), /This step was already started/);
});

test("A plan whose launch already has a branch with a number is not started again", async (t) => {
  const w = await world(t);
  const { requestId } = await w.plan("earlier");
  memory.branch(w.root, launchBranch(requestId) + "-2", "origin/main");
  w.end("earlier");
  w.pass(3);
  await w.observe();
  const { list } = (await w.read()).plans!;
  assert.equal(list.find((p) => p.id === requestId)!.state.kind, "unconfirmed");
  assert.equal(w.state.started.length, 0);
});
