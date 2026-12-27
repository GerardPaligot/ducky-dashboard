import "../testing/setup.ts";
import "./fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { fixture, serve, type Fixture } from "./worktrees.fixture.ts";
import { memory } from "./repositories.fixture.ts";

const minute = 60_000;

// A pull request with conflicts, whose author waits in its worktree.
async function world(t: TestContext, change: (f: Fixture) => void = () => {}) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = fixture();
  f.pr.conflicts = true;
  f.paseo.agents.push(f.paseoAgent("author", { labels: { asana: "42" } }));
  memory.setRef(f.tree, "refs/remotes/origin/topic", "HEAD");
  change(f);
  const s = await serve(t, f);
  const fix = (more: Partial<LaunchRequest> = {}) =>
    s.request({
      profile: "conflict-fixer",
      taskId: undefined,
      worktreeId: undefined,
      ...more,
    });
  return {
    f,
    s,
    fix,
    reuse: () => fix({ existingAgentId: "author" }),
    set: (id: string, value: object) =>
      Object.assign(
        f.paseo.agents.find((a) => "id" in a && a.id === id)!,
        value,
      ),
    now: () => new Date().toISOString(),
    pass: (minutes: number) => t.mock.timers.tick(minutes * minute),
    state: async () =>
      ((await s.get("snapshot")) as Snapshot).fixes!.map((x) => [
        x.state,
        x.agentId,
      ]),
    author: (id = s.projectId) => s.get(`projects/${id}/author?pr=7`),
  };
}

const already = {
  status: 409,
  body: { error: "An agent is already fixing this pull request." },
};

test("The author receives the previewed prompt, and the fix is followed until GitHub has no conflict", async (t) => {
  const { f, s, reuse, set, now, pass, state } = await world(t);
  assert.deepEqual(await state(), []);
  const value = await reuse();
  assert.equal((await s.launch(value)).status, 200);
  assert.equal(f.state.writes.length, 1);
  assert.deepEqual(f.state.writes[0].slice(-2), ["author", value.prompt]);
  // The tool still lists the agent as before the message.
  assert.deepEqual(await state(), [["fixing", "author"]]);
  pass(3);
  set("author", { status: "running", updatedAt: now() });
  assert.deepEqual(await state(), [["fixing", "author"]]);
  f.pr.headRefOid = "b".repeat(40);
  f.pr.conflicts = false;
  assert.deepEqual(await state(), []);
  set("author", { status: "idle", updatedAt: now() });
  // A later merge creates a new conflict, which this fix did not leave.
  f.pr.conflicts = true;
  pass(10);
  assert.deepEqual(await state(), []);
});

test("Conflicts that remain need attention two minutes after the agent finished", async (t) => {
  const { f, s, reuse, set, now, pass, state } = await world(t);
  await s.launch(await reuse());
  pass(3);
  set("author", { updatedAt: now() });
  assert.deepEqual(await state(), []);
  pass(3);
  assert.deepEqual(await state(), [["remain", "author"]]);
  // GitHub has not decided since a push.
  delete f.pr.conflicts;
  assert.deepEqual(await state(), []);
  f.pr.conflicts = true;
  assert.equal((await s.launch(await reuse())).status, 200);
  assert.deepEqual(await state(), [["fixing", "author"]]);
});

test("A conflict solved without a push ends the fix", async (t) => {
  const { f, s, reuse, set, now, pass, state } = await world(t);
  await s.launch(await reuse());
  pass(3);
  set("author", { updatedAt: now() });
  f.pr.conflicts = false;
  // This answer can be older than the fix.
  await state();
  f.pr.conflicts = true;
  pass(3);
  assert.deepEqual(await state(), [["remain", "author"]]);
  f.pr.conflicts = false;
  await state();
  f.pr.conflicts = true;
  assert.deepEqual(await state(), []);
});

test("Other work of the agent is not a fix", async (t) => {
  const { s, reuse, set, now, pass, state } = await world(t);
  await s.launch(await reuse());
  pass(2);
  set("author", { updatedAt: now() });
  const other = await s.request({
    profile: "investigator",
    prNumber: undefined,
    revision: undefined,
    worktreeId: undefined,
    existingAgentId: "author",
  });
  assert.equal((await s.launch(other)).status, 200);
  set("author", { status: "running", updatedAt: now() });
  pass(3);
  assert.deepEqual(await state(), [["remain", "author"]]);
});

test("A fix that ended stays ended when its agent works again", async (t) => {
  const { s, fix, reuse, set, now, pass, state } = await world(t);
  await s.launch(await reuse());
  pass(3);
  set("author", { updatedAt: now() });
  pass(3);
  assert.deepEqual(await state(), [["remain", "author"]]);
  pass(48 * 60);
  // The owner gave it other work in Paseo.
  set("author", { status: "running", updatedAt: now() });
  assert.deepEqual(await state(), [["remain", "author"]]);
  assert.equal((await s.launch(await fix())).status, 200);
  assert.deepEqual(await state(), [["fixing", "new-3"]]);
});

test("An agent that rests for a moment still fixes the conflicts", async (t) => {
  const { s, reuse, set, now, pass, state } = await world(t);
  await s.launch(await reuse());
  pass(3);
  set("author", { updatedAt: now() });
  pass(1);
  await state();
  set("author", { status: "running", updatedAt: now() });
  pass(10);
  assert.deepEqual(await state(), [["fixing", "author"]]);
});

test("An agent that its tool does not list for a while still fixes the conflicts", async (t) => {
  const { f, s, reuse, set, now, pass, state } = await world(t);
  await s.launch(await reuse());
  pass(3);
  set("author", { status: "running", updatedAt: now() });
  pass(10);
  const agents = f.paseo.agents.splice(0);
  await state();
  f.paseo.agents.push(...agents);
  assert.deepEqual(await state(), [["fixing", "author"]]);
});

test("A new agent has a minute to start before its fix can end", async (t) => {
  const { s, fix, set, now, pass, state } = await world(t);
  await s.launch(await fix());
  // Paseo can list it as idle first.
  set("new-2", { status: "idle", updatedAt: now(), workspaceId: "tree" });
  assert.deepEqual(await state(), [["fixing", "new-2"]]);
  assert.deepEqual(await s.launch(await fix()), already);
  pass(3);
  assert.deepEqual(await state(), [["remain", "new-2"]]);
});

test("A fix stays open while its tool does not answer", async (t) => {
  const { f, s, reuse, pass, state } = await world(t);
  await s.launch(await reuse());
  pass(30);
  f.state.paseoDown = true;
  assert.deepEqual(await state(), [["fixing", "author"]]);
});

test("A new agent fixes the conflicts in the worktree of the pull request", async (t) => {
  const { f, s, fix, state } = await world(t);
  const value = await fix({ worktreeId: f.tree });
  assert.equal((await s.launch(value)).status, 200);
  assert.equal(f.state.writes[0].at(-1), value.prompt);
  assert.match(value.prompt, /Work in this worktree/);
  assert.deepEqual(await state(), [["fixing", "new-1"]]);
});

test("Two fixes at once start one agent, also from two projects", async (t) => {
  const { f, s, fix, reuse } = await world(t);
  f.state.lists = false;
  const other = await s.bind(f.root, "8");
  const first = await fix();
  const replies = await Promise.all([
    s.launch(first),
    s.launch(await fix({ projectId: other, orchestrator: "orca" })),
    s.launch(await reuse()),
  ]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409, 409]);
  for (const reply of replies.filter((r) => r.status === 409))
    assert.deepEqual(reply, already);
  // The same request gets its first answer.
  const winner = replies.findIndex((r) => r.status === 200);
  if (winner === 0) assert.deepEqual(await s.launch(first), replies[0]);
  assert.equal(f.state.writes.filter((w) => w[0] !== "workspace").length, 1);
});

test("The same fix sent twice starts once", async (t) => {
  const { f, s, reuse } = await world(t);
  const value = await reuse();
  const [first, second] = await Promise.all([s.launch(value), s.launch(value)]);
  assert.equal(first.status, 200);
  assert.deepEqual(second, first);
  assert.equal(f.state.writes.length, 1);
});

for (const [name, change, message] of [
  ["has a new revision", { headRefOid: "c".repeat(40) }, /Refresh/],
  ["has another base", { baseRefName: "other" }, /Refresh|updated prompt/],
  ["has no conflict any more", { conflicts: false }, /no conflict.*Refresh/],
  ["is in a fork", { isCrossRepository: true }, /in this repository/],
  ["is closed", { number: 8 }, /Refresh|unavailable/],
] as const)
  test(`Nothing starts when the pull request ${name}`, async (t) => {
    const { f, s, fix, reuse } = await world(t);
    const values = [
      await reuse(),
      await fix(),
      await fix({ worktreeId: f.tree }),
    ];
    Object.assign(f.pr, change);
    for (const value of values) {
      const { status, body } = await s.launch(value);
      assert.ok(status === 409 || status === 404);
      assert.match(body.error, message);
    }
    assert.deepEqual(f.state.writes, []);
    assert.deepEqual((await s.project()).assignments, []);
  });

test("A fix can start while GitHub has not decided", async (t) => {
  const { f, s, reuse } = await world(t);
  delete f.pr.conflicts;
  assert.equal((await s.launch(await reuse())).status, 200);
});

// A fix that waits because another launch holds the turn of Orca.
async function queued(t: TestContext, where: "new" | "shared" | "reused") {
  const w = await world(t);
  const { f, s, fix } = w;
  const orca = { orchestrator: "orca" } as const;
  let existingAgentId: string | undefined;
  if (where === "reused") {
    // Ducky knows the account of an Orca agent that it started.
    await s.launch(await s.request({ ...orca, profile: "ci-fixer" }));
    existingAgentId = "new-1";
    f.orca.rows[1].agents = [f.orcaAgent(existingAgentId)];
    await s.project();
  }
  const other = await s.request({
    ...orca,
    profile: "auto",
    prNumber: undefined,
    revision: undefined,
    worktreeId: undefined,
  });
  const value = await fix({
    ...orca,
    existingAgentId,
    worktreeId: where === "shared" ? f.tree : undefined,
  });
  let release = () => {};
  f.state.gate = new Promise((resolve) => (release = resolve));
  // The other agent must not make the worktree look busy.
  f.state.lists = false;
  const launches = async () => (await s.project()).assignments!.length;
  const before = { launches: await launches(), writes: f.state.writes.length };
  const reserved = async (count: number) => {
    while ((await launches()) !== before.launches + count)
      await new Promise((resolve) => setTimeout(resolve, 5));
  };
  const first = s.launch(other);
  await reserved(1);
  const second = s.launch(value);
  await reserved(2);
  return { ...w, before, launches, release, first, second };
}

for (const where of ["new", "shared", "reused"] as const) {
  test(`A push during the wait for Orca stops a fix by a ${where} agent`, async (t) => {
    const w = await queued(t, where);
    w.f.pr.headRefOid = "c".repeat(40);
    w.release();
    assert.equal((await w.first).status, 200);
    const { status, body } = await w.second;
    assert.equal(status, 409);
    assert.match(body.error, /Nothing was started/);
    // Only the other launch.
    assert.equal(w.f.state.writes.length, w.before.writes + 1);
    assert.equal(await w.launches(), w.before.launches + 1);
  });

  test(`A long wait for Orca does not end a fix by a ${where} agent`, async (t) => {
    const w = await queued(t, where);
    w.pass(10);
    w.release();
    assert.equal((await w.first).status, 200);
    assert.equal((await w.second).status, 200);
    // Orca does not show the new work yet.
    assert.deepEqual(
      (await w.state()).map(([state]) => state),
      ["fixing"],
    );
  });
}

test("The form selects the agent that wrote the pull request", async (t) => {
  const { f, s, author } = await world(t);
  assert.deepEqual(await author(), { id: "author" });
  // A reviewer that shares the worktree is not the author.
  assert.equal((await s.launch(await s.request())).status, 200);
  await s.project();
  Object.assign(f.paseo.agents[1], {
    status: "idle",
    updatedAt: "2026-02-01",
  });
  assert.deepEqual(await author(), { id: "author" });
});

test("A guest that fixed a pull request does not become its author", async (t) => {
  const { f, s, set, author } = await world(t);
  await s.launch(await s.request({ profile: "ci-fixer" }));
  await s.project();
  set("new-1", { status: "idle", updatedAt: "2026-02-01" });
  assert.deepEqual(await author(), { id: "author" });
  f.paseo.agents.shift();
  assert.deepEqual(await author(), {
    reason: "Ducky does not know which agent wrote it.",
  });
});

test("The launch that made the branch names its author", async (t) => {
  const { f, s, set, author } = await world(t);
  const value = await s.request({
    profile: "auto",
    prNumber: undefined,
    revision: undefined,
    worktreeId: undefined,
  });
  await s.launch(value);
  await s.project();
  set("new-2", {
    status: "idle",
    updatedAt: "2026-01-01",
    workspaceId: "tree",
  });
  set("author", { updatedAt: "2026-02-01" });
  f.pr.branch = "ducky/" + value.requestId;
  memory.renameBranch(f.tree, f.pr.branch);
  assert.deepEqual(await author(), { id: "new-2" });
  // Its tool can add a number to the name.
  f.pr.branch += "-2";
  memory.renameBranch(f.tree, f.pr.branch);
  assert.deepEqual(await author(), { id: "new-2" });
  // It went on with other work there.
  memory.renameBranch(f.tree, "other");
  assert.deepEqual(await author(), {
    reason: "Its worktree is on another branch.",
  });
});

const refusals: [string, string, (f: Fixture) => unknown][] = [
  [
    "no agent is on the branch",
    "Ducky does not know which agent wrote it.",
    (f) => f.paseo.agents.pop(),
  ],
  [
    "it is running",
    "It is working.",
    (f) => Object.assign(f.paseo.agents[0], { status: "running" }),
  ],
  [
    "another agent works in its worktree",
    "Another agent is working in its worktree.",
    (f) => f.orca.rows[1].agents.push(f.orcaAgent("other", true)),
  ],
  [
    "it failed",
    "It cannot be reused in this project now.",
    (f) => Object.assign(f.paseo.agents[0], { status: "failed" }),
  ],
  [
    "a file is not committed",
    "Its worktree has uncommitted changes.",
    (f) => writeFileSync(join(f.tree, "new.txt"), "new"),
  ],
  [
    "a commit is not pushed",
    "Its worktree has commits that are not on GitHub.",
    (f) => f.commit(),
  ],
  [
    "GitHub cannot say if a commit is pushed",
    "Ducky could not read its worktree.",
    (f) => {
      f.commit();
      f.github.down = true;
    },
  ],
  [
    "a tool does not answer",
    "Ducky could not check Orca. Orca answered with an error. Check the local Orca app and CLI.",
    (f) => (f.orca.run = () => Promise.reject(Error("secret"))),
  ],
];
for (const [name, reason, change] of refusals)
  test("The author is not selected when " + name, async (t) => {
    const { author } = await world(t, change);
    assert.deepEqual(await author(), { reason });
  });

test("The author needs an open pull request of a known project", async (t) => {
  const { s } = await world(t);
  for (const [path, status] of [
    [`${s.projectId}/author`, 400],
    [`${s.projectId}/author?pr=x`, 400],
    [`${s.projectId}/author?pr=8`, 404],
    [`${crypto.randomUUID()}/author?pr=7`, 404],
  ] as const)
    assert.equal((await s.read("projects/" + path)).status, status, path);
});
