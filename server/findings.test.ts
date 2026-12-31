import "../testing/setup.ts";
import "./fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { queue } from "../shared/state/work.ts";
import { type Thread } from "../shared/findings.ts";
import { launchPrompt } from "../shared/launch.ts";
import { needsOwner } from "../shared/progress.ts";
import { type Finding } from "../shared/schema/findings.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { openProjects } from "./storage/projects.ts";
import { fixture, serve, type Fixture } from "./worktrees.fixture.ts";
import { memory } from "./repositories.fixture.ts";

const minute = 60_000;

const thread = (id: number, more: Partial<Thread> = {}): Thread => ({
  id,
  resolved: false,
  comments: 1,
  answered: false,
  robot: true,
  ...more,
});

// A pull request with three robot comments, whose author waits in its worktree.
async function world(t: TestContext, change: (f: Fixture) => void = () => {}) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture(undefined, true);
  f.pr.unresolved = 3;
  f.state.threads = [thread(503), thread(501), thread(502)];
  f.paseo.agents.push(f.paseoAgent("author", { labels: { asana: "42" } }));
  change(f);
  const s = await serve(t, f);
  const overview = (): Promise<Snapshot> => s.get("snapshot");
  const finding = async (): Promise<Finding | undefined> =>
    (await overview()).findings![0];
  // What the page sends for what it shows.
  const send = async (more: Partial<LaunchRequest> = {}) => {
    const { findings, prs, projects } = await overview();
    const value: LaunchRequest = {
      requestId: findings![0].requestId,
      orchestrator: "paseo",
      projectId: s.projectId,
      existingAgentId: "author",
      profile: "findings-fixer",
      provider: "codex",
      prNumber: 7,
      revision: prs[0].headRefOid,
      instructions: "",
      ...more,
    };
    const data = { agents: [], tasks: [], errors: {} };
    // A project with nothing at work has its name on its own page.
    const own = await s.project(value.projectId);
    const prompt = launchPrompt(value, {
      ...{ ...data, findings, prs },
      projects: [...projects!, ...own.projects!],
    });
    return { ...value, prompt };
  };
  return {
    f,
    s,
    send,
    finding,
    overview,
    // Both from one refresh.
    async result() {
      const data = await overview();
      return { sent: data.findings![0]?.sent, needs: needsIn(data) };
    },
    set: (id: string, value: object) =>
      Object.assign(
        f.paseo.agents.find((a) => "id" in a && a.id === id)!,
        value,
      ),
    now: () => new Date().toISOString(),
    pass: (minutes: number) => t.mock.timers.tick(minutes * minute),
    // The agent worked for three minutes, then ended.
    ends() {
      t.mock.timers.tick(3 * minute);
      this.set("author", { status: "idle", updatedAt: this.now() });
    },
    sent: async () => (await finding())?.sent,
  };
}

const needsIn = (data: Snapshot) =>
  queue(data)
    .filter(({ entry }) => entry.kind !== "Agent")
    .map(({ entry, reason }) => [entry.kind, reason]);

test("The overview names the robot comments that no person answered, in every order", async (t) => {
  const { f, s, finding } = await world(t);
  f.state.threads!.push(
    thread(504, { resolved: true }),
    thread(505, { comments: 2, robot: false }),
  );
  const { requestId, ...shown } = (await finding())!;
  assert.deepEqual(shown, { url: f.pr.url, open: [501, 502, 503] });
  // Another device sees the same ID, and nothing is read again.
  assert.equal((await finding())!.requestId, requestId);
  assert.equal(f.state.threadReads, 1);
  // A change has another ID.
  f.state.threads!.pop();
  f.state.threads![0].resolved = true;
  f.pr.unresolved = 2;
  const changed = (await finding())!;
  assert.deepEqual(changed.open, [501, 502]);
  assert.notEqual(changed.requestId, requestId);
  // The page of the project has them too.
  assert.equal((await s.project()).findings!.length, 1);
  f.pr.unresolved = 0;
  assert.equal(await finding(), undefined);
  assert.equal(f.state.threadReads, 2);
});

test("Comments that GitHub cannot give are a problem, not an empty list", async (t) => {
  const { overview } = await world(t, (f) => {
    f.state.threads = undefined;
  });
  const { errors, findings, held } = await overview();
  assert.deepEqual(findings, []);
  assert.equal(held![0].unread, true);
  assert.match(errors.findings!, /robot comments of some pull requests/);
  assert.doesNotMatch(errors.findings!, /secret/);
  // The lists of pull requests are complete.
  assert.equal(errors.github, undefined);
});

test("Older comments are a problem of the comments only", async (t) => {
  const { f, finding, overview, pass } = await world(t);
  await finding();
  assert.equal((await overview()).held![0].unread, undefined);
  f.state.threads = undefined;
  // One failure alone is not worth a notice.
  for (const _ of [1, 2]) {
    pass(24 * 60);
    await overview();
  }
  const { errors, findings, held } = await overview();
  assert.deepEqual(findings![0].open, [501, 502, 503]);
  assert.equal(held![0].unread, true);
  assert.ok(errors.findings);
  assert.equal(errors.github, undefined);
});

test("The author gets the previewed message in its conversation, and the task shows what became of each comment", async (t) => {
  const w = await world(t);
  const { f, s, send, set, now, sent, finding } = w;
  const before = await finding();
  const value = await send();
  const { status, body } = await s.launch(value);
  assert.equal(status, 200);
  assert.equal(f.state.writes.length, 1);
  assert.deepEqual(f.state.writes[0].slice(-2), ["author", value.prompt]);
  assert.equal(body.assignment.existingAgentId, "author");
  assert.equal(body.assignment.model, undefined);
  assert.deepEqual(await sent(), { state: "working", agentId: "author" });
  set("author", { status: "running", updatedAt: now() });
  // It fixed one, refused one and forgot one.
  f.pr.headRefOid = "b".repeat(40);
  f.pr.unresolved = 2;
  f.state.threads = [
    thread(501, { resolved: true, comments: 2, answered: true }),
    thread(502, { comments: 2, answered: true }),
    thread(503),
  ];
  assert.deepEqual(await sent(), { state: "working", agentId: "author" });
  w.ends();
  const data = await w.overview();
  const after = data.findings![0];
  assert.deepEqual(after.sent, {
    ...{ state: "done", agentId: "author" },
    ...{ resolved: 1, answered: 1, unanswered: 1 },
  });
  assert.equal(needsIn(data).flat().includes("Findings not handled"), false);
  assert.deepEqual(after.open, [502, 503]);
  assert.notEqual(after.requestId, before!.requestId);
  // Every comment is resolved, and the task still says what became of them.
  f.pr.unresolved = 0;
  for (const one of f.state.threads) one.resolved = true;
  const last = (await finding())!;
  assert.deepEqual(last.open, []);
  assert.equal(last.sent!.state === "done" && last.sent!.resolved, 3);
});

test("An agent that pushed nothing and answered nothing needs the owner, after two minutes", async (t) => {
  const w = await world(t);
  await w.s.launch(await w.send());
  w.ends();
  assert.deepEqual(await w.sent(), { state: "working", agentId: "author" });
  w.pass(3);
  const { sent, needs } = await w.result();
  assert.deepEqual(sent, {
    ...{ state: "nothing", agentId: "author" },
    ...{ resolved: 0, answered: 0, unanswered: 3 },
  });
  assert.deepEqual(needs[0], ["Task", "Findings not handled"]);
  // What the agent does later is other work.
  w.pass(60);
  w.set("author", { status: "running", updatedAt: w.now() });
  assert.equal((await w.sent())!.state, "nothing");
  // The owner can send them again.
  w.set("author", { status: "idle", updatedAt: w.now() });
  assert.equal((await w.s.launch(await w.send())).status, 200);
  assert.equal(w.f.state.writes.length, 2);
  assert.equal((await w.sent())!.state, "working");
});

test("An agent that leaves its earlier answers as they are did what it was asked", async (t) => {
  const refused = [501, 502].map((id) =>
    thread(id, { comments: 2, answered: true }),
  );
  const w = await world(t, (f) => {
    f.state.threads = refused;
  });
  await w.s.launch(await w.send());
  w.ends();
  assert.deepEqual(await w.sent(), { state: "working", agentId: "author" });
  w.pass(3);
  const { sent, needs } = await w.result();
  assert.deepEqual(sent, {
    ...{ state: "done", agentId: "author" },
    ...{ resolved: 0, answered: 2, unanswered: 0 },
  });
  assert.equal(needs.flat().includes("Findings not handled"), false);
});

test("A comment that never got an answer needs the owner, whatever the others have", async (t) => {
  const w = await world(t, (f) => {
    f.state.threads![0] = thread(503, { comments: 2, answered: true });
  });
  await w.s.launch(await w.send());
  w.ends();
  w.pass(3);
  assert.deepEqual(await w.sent(), {
    ...{ state: "nothing", agentId: "author" },
    ...{ resolved: 0, answered: 1, unanswered: 2 },
  });
});

test("A comment of a person is not an answer of the agent", async (t) => {
  const w = await world(t);
  await w.s.launch(await w.send());
  w.f.state.threads![0] = thread(503, { comments: 2, robot: false });
  w.ends();
  w.pass(3);
  assert.deepEqual(await w.sent(), {
    ...{ state: "nothing", agentId: "author" },
    ...{ resolved: 0, answered: 0, unanswered: 3 },
  });
});

test("Two clicks and two devices send the findings once", async (t) => {
  const { f, s, send } = await world(t);
  const [value, other] = [await send(), await send()];
  assert.deepEqual(value, other);
  const [first, second] = await Promise.all([s.launch(value), s.launch(other)]);
  assert.equal(first.status, 200);
  assert.deepEqual(second, first);
  // A device that still shows the page from before.
  f.pr.headRefOid = "b".repeat(40);
  assert.deepEqual(await s.launch(value), first);
  assert.equal(f.state.writes.length, 1);
});

test("Two projects of one repository do not both send them", async (t) => {
  const { f, s, send } = await world(t);
  const other = await s.bind(f.root, "8");
  const second = await send({
    projectId: other,
    requestId: crypto.randomUUID(),
  });
  assert.equal((await s.launch(await send())).status, 200);
  const { status, body } = await s.launch(second);
  assert.equal(status, 409);
  assert.match(body.error, /already has the findings/);
  assert.equal(f.state.writes.length, 1);
});

test("A message that is not confirmed is never sent again", async (t) => {
  const w = await world(t);
  w.f.state.fails = true;
  const value = await w.send();
  const { status, body } = await w.s.launch(value);
  assert.equal(status, 200);
  assert.equal(body.assignment.status, "uncertain");
  const uncertain = { state: "uncertain", agentId: "author" };
  assert.deepEqual(await w.sent(), uncertain);
  w.f.state.fails = false;
  w.pass(24 * 60);
  assert.deepEqual(await w.sent(), uncertain);
  // The same request gets its answer, and a new one is refused.
  assert.equal((await w.s.launch(value)).body.assignment.status, "uncertain");
  const again = await w.s.launch(await w.send());
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already has the findings/);
  assert.equal(w.f.state.writes.length, 1);
  // It had arrived.
  w.set("author", { status: "running", updatedAt: w.now() });
  assert.equal((await w.sent())!.state, "working");
});

for (const [profile, taskId] of [
  ["reviewer", undefined],
  ["reviewer", "42"],
  ["perf-reviewer", undefined],
  ["simplifier", undefined],
  ["tester", undefined],
  ["test-checker", undefined],
  ["interface-reviewer", undefined],
  ["security-reviewer", undefined],
  ["challenger", "42"],
] as const)
  test(`Nothing is sent while a ${profile} runs${taskId ? " for the task" : ""}, and it is cleared after the send`, async (t) => {
    const w = await world(t);
    const review = await w.s.request({
      ...{ profile, taskId },
      orchestrator: "orca",
    });
    assert.equal((await w.s.launch(review)).status, 200);
    assert.equal((await w.finding())!.reviewing, true);
    const early = await w.s.launch(await w.send());
    assert.equal(early.status, 409);
    assert.match(early.body.error, /review.* still running/);
    w.pass(5);
    // It ended, and the owner has not read it.
    const id = "new-1";
    w.f.orca.rows[1].agents[0] = {
      ...w.f.orcaAgent(id),
      updatedAt: Date.now(),
      activity: { unread: true },
    };
    assert.deepEqual(
      queue(await w.overview()).flatMap(({ entry }) =>
        entry.kind === "Agent" ? [entry.value.id] : [],
      ),
      [id],
    );
    assert.equal((await w.finding())!.reviewing, undefined);
    w.pass(1);
    const { status, body } = await w.s.launch(await w.send());
    assert.equal(status, 200, body.error);
    const { agents } = await w.overview();
    assert.ok(!agents.some((a) => a.id === id && needsOwner(a)));
    assert.equal(
      agents.find((a) => a.id === id)!.cleared,
      "you sent the findings of a review on this pull request after it",
    );
  });

for (const profile of ["review-fixer", "conflict-fixer"] as const)
  test(`Nothing is sent while a ${profile} works in another worktree`, async (t) => {
    const w = await world(t, (f) => {
      f.pr.conflicts = true;
      // The new agent does not make the worktree of the author busy.
      f.state.lists = false;
    });
    const fixer = await w.s.request({
      ...{ profile, taskId: undefined, worktreeId: undefined },
    });
    const started = await w.s.launch(fixer);
    assert.equal(started.status, 200, started.body.error);
    const writes = w.f.state.writes.length;
    const agent = w.f.paseoAgent(started.body.assignment.agentId, {
      ...{ status: "running", workspaceId: "base", cwd: w.f.root },
      updatedAt: w.now(),
    });
    w.f.paseo.agents.push(agent);
    w.pass(10);
    assert.equal((await w.finding())!.fixing, true);
    const early = await w.s.launch(await w.send());
    assert.equal(early.status, 409);
    assert.match(early.body.error, /already fixing.*Nothing was sent/);
    assert.equal(w.f.state.writes.length, writes);
    w.set(agent.id, { status: "idle", updatedAt: w.now() });
    assert.equal((await w.finding())!.fixing, undefined);
    const { status, body } = await w.s.launch(await w.send());
    assert.equal(status, 200, body.error);
  });

test("A review of the past does not run while its tool is down", async (t) => {
  const w = await world(t);
  await w.s.launch(await w.s.request());
  w.pass(60);
  w.set("new-1", { status: "idle", updatedAt: w.now() });
  w.f.state.paseoDown = true;
  assert.equal((await w.finding())!.reviewing, undefined);
});

for (const [name, change, message] of [
  [
    "has a new commit",
    (f: Fixture) => (f.pr.headRefOid = "c".repeat(40)),
    /new commit\. Nothing was sent\. Look at the pull request again/,
  ],
  [
    "has another robot comment",
    (f: Fixture) => f.state.threads!.push(thread(504)),
    /comments changed\. Nothing was sent\. Look/,
  ],
  [
    "has a comment that a person answered",
    (f: Fixture) => (f.state.threads![0].robot = false),
    /comments changed\. Nothing was sent\. Look/,
  ],
  [
    "has no unresolved comment left",
    (f: Fixture) => (f.state.threads = []),
    /No robot comment is unresolved/,
  ],
  [
    "cannot be read",
    (f: Fixture) => (f.state.threads = undefined),
    /could not read the comments.*Nothing was sent/,
  ],
  [
    "is in a fork",
    (f: Fixture) => (f.pr.isCrossRepository = true),
    /in this repository/,
  ],
] as const)
  test(`Nothing is sent when the pull request ${name}`, async (t) => {
    const { f, s, send } = await world(t);
    const value = await send();
    change(f);
    const { status, body } = await s.launch(value);
    assert.ok(status === 409 || status === 502);
    assert.match(body.error, message);
    assert.deepEqual(f.state.writes, []);
    assert.deepEqual((await s.project()).assignments, []);
  });

test("After a refusal the page shows the comments of now", async (t) => {
  const { f, s, send, finding } = await world(t);
  const value = await send();
  // The list of pull requests does not show the change yet.
  f.state.threads!.push(thread(504));
  assert.equal((await s.launch(value)).status, 409);
  assert.deepEqual((await finding())!.open, [501, 502, 503, 504]);
  assert.equal((await s.launch(await send())).status, 200);
});

for (const [name, reason, change] of [
  [
    "is working",
    /It is working/,
    (f: Fixture) => Object.assign(f.paseo.agents[0], { status: "running" }),
  ],
  [
    "is gone",
    /does not know which agent wrote it/,
    (f: Fixture) => f.paseo.agents.pop(),
  ],
  [
    "has uncommitted changes",
    /uncommitted changes/,
    (f: Fixture) => writeFileSync(join(f.tree, "new.txt"), "new"),
  ],
  [
    "has a commit that is not on GitHub",
    /commits that are not on GitHub/,
    (f: Fixture) => f.commit(),
  ],
  [
    "is on another branch",
    /does not know|another branch/,
    (f: Fixture) => memory.renameBranch(f.tree, "other"),
  ],
] as const)
  test(`The author does not get them when it ${name}`, async (t) => {
    const { f, s, send } = await world(t);
    const value = await send();
    change(f);
    const { status, body } = await s.launch(value);
    assert.equal(status, 409);
    assert.match(body.error, reason);
    assert.match(body.error, /Nothing was sent.*new agent/);
    assert.deepEqual(f.state.writes, []);
  });

test("Only the agent that wrote the pull request gets them", async (t) => {
  const { f, s, send } = await world(t, (f) => {
    f.paseo.agents.push(f.paseoAgent("older", { updatedAt: "2025-01-01" }));
  });
  const other = await s.launch(await send({ existingAgentId: "older" }));
  assert.equal(other.status, 409);
  assert.match(other.body.error, /Another agent wrote/);
  for (const more of [
    { existingAgentId: undefined },
    { revision: undefined },
    { taskId: "42" },
  ])
    assert.equal((await s.launch(await send(more))).status, 400);
  assert.deepEqual(f.state.writes, []);
});

// The author is an agent in Orca, and another launch holds the turn of Orca.
async function queued(t: TestContext) {
  const w = await world(t, (f) => {
    f.paseo.agents = [];
  });
  const { f, s, send } = w;
  const orca = { orchestrator: "orca", worktreeId: undefined } as const;
  // Ducky knows the account of an Orca agent that it started.
  const first = await s.request({ ...orca, profile: "ci-fixer" });
  await s.launch(first);
  f.pr.branch = "ducky/" + first.requestId;
  memory.renameBranch(f.tree, f.pr.branch);
  f.orca.rows[1].agents = [f.orcaAgent("new-1")];
  w.pass(10);
  await s.project();
  const other = await s.request({
    ...orca,
    profile: "auto",
    prNumber: undefined,
    revision: undefined,
  });
  const value = await send({ orchestrator: "orca", existingAgentId: "new-1" });
  let release = () => {};
  f.state.gate = new Promise((resolve) => (release = resolve));
  // The other agent must not make the worktree look busy.
  f.state.lists = false;
  // Asked every few milliseconds, so without a refresh of the page.
  const store = openProjects(f.state.dbPath);
  t.after(() => store.close());
  const launches = () => store.assignments(s.projectId).length;
  const reserved = async (count: number) => {
    while (launches() !== count)
      await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const running = s.launch(other);
  await reserved(2);
  const waiting = s.launch(value);
  await reserved(3);
  return { ...w, release, running, waiting, value, launches };
}

test("An author in Orca gets them when its turn comes, however long the wait", async (t) => {
  const w = await queued(t);
  w.pass(10);
  w.release();
  assert.equal((await w.running).status, 200);
  const { status, body } = await w.waiting;
  assert.equal(status, 200, body.error);
  assert.deepEqual(w.f.state.writes.at(-1)!.slice(-1), [w.value.prompt]);
  assert.deepEqual(await w.sent(), { state: "working", agentId: "new-1" });
});

for (const [name, change] of [
  ["a push", (f: Fixture) => (f.pr.headRefOid = "c".repeat(40))],
  ["a new comment", (f: Fixture) => f.state.threads!.push(thread(504))],
  ["a new local commit", (f: Fixture) => f.commit()],
] as const)
  test(`${name} during the wait for Orca stops the message`, async (t) => {
    const w = await queued(t);
    const writes = w.f.state.writes.length;
    change(w.f);
    w.release();
    assert.equal((await w.running).status, 200);
    const { status, body } = await w.waiting;
    assert.equal(status, 409);
    assert.match(body.error, /Nothing was sent/);
    assert.equal(w.f.state.writes.length, writes);
    assert.equal(w.launches(), 2);
    assert.equal((await w.s.project()).assignments!.length, 2);
  });
