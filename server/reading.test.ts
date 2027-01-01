import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { type Git } from "./git.ts";
import { bench, type Bench } from "./reading.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { minute } from "./workflows.fixture.ts";
import { alone } from "./worktrees.ts";

// Where a look at a whole project starts. `reading-git.test.ts` has what protects the work, and
// `reading-looks.test.ts` the looks themselves.

const clocked = (t: TestContext) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  return (minutes: number) => t.mock.timers.tick(minutes * minute);
};

// Memory gives a new answer to one question.
const answering = (change: Partial<Git>) =>
  bench({
    ...memory,
    git: Object.assign(Object.create(memory.git) as Git, change),
  });

const next = (b: Bench) => b.publish({ [crypto.randomUUID()]: "new\n" });

test("The first look makes the folder without a branch, and the next ones use it, also after a restart", async () => {
  const b = bench();
  const path = await b.settled(b.first);
  assert.equal(b.making.asked.length, 1);
  const [, tree] = (await b.trees())[0];
  assert.deepEqual([tree.head, tree.branch], [b.first, ""]);
  assert.equal(b.folder()!.path, path);
  b.restart();
  const commit = next(b);
  const look = await b.look(commit);
  assert.equal(look.path, path);
  // The agent of the look before is still listed there.
  assert.equal(look.agents!.length, 1);
  assert.equal(memory.id(path), commit);
  assert.equal(b.making.asked.length, 1);
});

test("The latest code is what the code service has now", async () => {
  const b = bench();
  memory.commit(b.github, "Not here yet");
  const commit = memory.id(b.github);
  assert.notEqual(memory.id(b.root, "origin/main"), commit);
  assert.equal(await b.latest(), commit);
  const main = memory.id(b.root);
  assert.equal(main, b.first);
  // Each of these is about the code service or Git.
  memory.setDefault(b.root, null);
  await assert.rejects(b.latest(), { status: 502, message: /origin\/HEAD/ });
  memory.setDefault(b.root, "main");
  for (const question of ["fetchBranch", "commitAt"] as const) {
    const again = memory.fail("slow", question);
    await assert.rejects(b.latest(), {
      status: 502,
      message: /could not get the latest code, so nothing started/,
    });
    again();
  }
});

test("Two looks at one commit read together, and one at another commit gets its own worktree", async () => {
  const b = bench();
  const first = await b.look(b.first);
  const second = await b.look(b.first);
  assert.equal(second.path, first.path);
  const commit = next(b);
  assert.deepEqual(
    [(await b.look(commit)).path, (await b.look(commit)).commit],
    [undefined, commit],
  );
  assert.equal(memory.id(first.path!), b.first);
  // The folder is there again for the next one, once both are over.
  b.over(first);
  assert.equal((await b.look(commit)).path, undefined);
  b.over(second);
  assert.equal((await b.look(commit)).path, first.path);
});

test("Two looks do not read together in a folder that is not as the commit", async () => {
  const b = bench();
  const { path } = await b.look(b.first);
  b.write(path!, { mine: "mine\n" });
  assert.equal((await b.look(b.first)).path, undefined);
  rmSync(path + "/mine");
  assert.equal((await b.look(b.first)).path, path);
  // Its agent made a branch there, so the folder is not one for the looks any more.
  memory.checkout(path!, { create: "mine" });
  const look = await b.look(b.first);
  assert.ok(look.path && look.path !== path);
  assert.equal(memory.branchOf(path!), "mine");
});

test("A look whose agent is not listed yet keeps the folder in place, however long", async (t) => {
  const pass = clocked(t);
  const b = bench();
  const first = await b.look(b.first, { listed: false });
  for (const minutes of [1, 30]) {
    pass(minutes);
    assert.equal((await b.look(next(b))).path, undefined);
  }
  assert.equal(memory.id(first.path!), b.first);
  b.over(first);
  assert.equal((await b.look(next(b))).path, first.path);
});

test("Another agent that works in the folder keeps every look out", async () => {
  const b = bench();
  const path = await b.settled(b.first);
  // The owner started it in the tool.
  b.state.agents.push({ id: "own", status: "running", path });
  assert.equal((await b.look(b.first)).path, undefined);
  b.state.agents.pop();
  // The agent of a look, which the owner gave something else to do since.
  const look = await b.look(b.first);
  assert.equal(look.path, path);
  const agentId = "agent-" + look.requestId;
  b.launched("auto", { agent: false, existingAgentId: agentId });
  assert.equal((await b.look(b.first)).path, undefined);
});

const gone: [string, (b: Bench, path: string) => void][] = [
  ["Git does not list", (b, path) => memory.removeWorktree(b.root, path)],
  ["is not on the disk", (_, path) => rmSync(path, { recursive: true })],
  ["the tool does not know", (b) => void b.state.workspaces.pop()],
];

for (const [name, lose] of gone)
  test(`After a folder that ${name}, the next look makes another one`, async (t) => {
    const pass = clocked(t);
    const b = bench();
    const path = await b.settled(b.first);
    pass(6);
    lose(b, path);
    const look = await b.look(b.first);
    assert.ok(look.path && look.path !== path);
    assert.equal(b.folder()!.path, look.path);
  });

test("A folder that is locked, or that a project uses, is not for the looks any more", async () => {
  for (const take of [
    (b: Bench, path: string) => memory.lock(b.root, path),
    (b: Bench, path: string) =>
      b.stores.projects.rebind({ ...b.project, workspaceId: path }),
  ]) {
    const b = bench();
    const path = await b.settled(b.first);
    take(b, path);
    assert.notEqual((await b.look(next(b))).path, path);
    assert.equal(memory.id(path), b.first);
  }
});

test("The main folder never becomes the reading folder", async () => {
  const b = bench();
  // The folder of the project is itself a worktree of the main one.
  const own = b.root + "-own";
  memory.addWorktree(b.root, own, { create: "own", from: b.first });
  b.stores.projects.enable(own);
  b.stores.projects.rebind({ ...b.project, sourceId: own, workspaceId: own });
  await b.look(b.first, { at: own });
  const row = b.stores.reading.of(own, "paseo")!;
  b.stores.reading.save({ ...row, path: b.root });
  // Nothing but its place says that it is not one for the looks.
  memory.checkout(b.root, { detach: b.first });
  const { path } = await b.look(next(b), { at: own });
  assert.ok(path && path !== b.root);
  assert.equal(memory.id(b.root), b.first);
});

test("Another agent tool has a folder of its own, and the first one stays", async () => {
  const b = bench();
  const path = await b.settled(b.first);
  const look = await b.look(b.first, { tool: "orca" });
  assert.ok(look.path && look.path !== path);
  assert.equal(b.folder("paseo")!.path, path);
  assert.equal(b.folder("orca")!.path, look.path);
});

test("Two looks at once, without a folder yet, make one", async () => {
  const b = bench();
  // The second one asks while the tool still makes the folder.
  b.making.wait = new Promise((resolve) => setTimeout(resolve, 20));
  const [first, second] = await Promise.all([b.look(b.first), b.look(b.first)]);
  assert.ok(first.path);
  assert.equal(second.path, first.path);
  assert.equal(b.making.asked.length, 1);
  assert.equal(b.stores.reading.list().length, 1);
});

test("A folder whose answer was lost is found again, without a second one", async () => {
  const b = bench();
  b.state.suffix = "-2";
  b.making.next = "lost";
  await assert.rejects(b.look(b.first), {
    temporary: true,
    message: /Paseo did not confirm/,
  });
  b.restart();
  const look = await b.look(b.first);
  assert.equal(look.path, b.making.asked[0].path);
  assert.equal(memory.branchOf(look.path!), "");
  assert.equal((await b.trees()).length, 1);
});

test("While the tool can still be making the folder, the looks wait, but not for ever", async (t) => {
  const pass = clocked(t);
  const b = bench();
  b.making.next = "late";
  await assert.rejects(b.look(b.first), /did not confirm/);
  pass(4);
  await assert.rejects(b.look(b.first), {
    temporary: true,
    message: /can still be making the reading folder/,
  });
  assert.equal(b.making.asked.length, 1);
  pass(2);
  assert.equal((await b.look(b.first)).path, b.making.asked[1].path);
});

test("While the tool does not list the folder yet, the looks wait", async (t) => {
  const pass = clocked(t);
  const b = bench();
  const path = await b.settled(b.first);
  const [row] = b.state.workspaces.splice(1);
  await assert.rejects(b.look(b.first), /can still be making/);
  assert.equal(b.folder()!.path, path);
  b.state.workspaces.push(row);
  pass(1);
  assert.equal((await b.look(b.first)).path, path);
});

test("When the tool made nothing, the next look asks it again at once", async () => {
  const b = bench();
  b.making.next = "nothing";
  await assert.rejects(b.look(b.first), {
    temporary: true,
    message: "Nothing was started. It made nothing.",
  });
  assert.equal(b.folder(), undefined);
  assert.ok((await b.look(b.first)).path);
});

test("A new folder that Git could not prepare is used by the next look", async () => {
  const b = bench();
  const again = memory.fail("slow", "detachAt");
  await assert.rejects(b.look(b.first), {
    temporary: true,
    message: /could not prepare/,
  });
  again();
  const { path } = b.folder()!;
  assert.ok(path);
  assert.equal((await b.look(b.first)).path, path);
  assert.equal(b.making.asked.length, 1);
});

// What nobody answers is neither "empty" nor "gone".
const silences: [string, (b: Bench) => () => void, RegExp][] = [
  ...(["worktrees", "statusOf", "placeOf", "countBeyond"] as const).map(
    (question): (typeof silences)[number] => [
      "Git about " + question,
      () => memory.fail("slow", question),
      /Git could not read the reading folder/,
    ],
  ),
  [
    "a tool that the project does not use",
    (b) => {
      b.state.down = ["orca"];
      return () => (b.state.down = []);
    },
    /could not check Orca/,
  ],
  [
    "the list of the tools",
    (b) => {
      b.state.fails = true;
      return () => (b.state.fails = false);
    },
    /agent tools did not answer/,
  ],
];

for (const [name, stop, reason] of silences)
  test(`Without an answer of ${name}, nothing starts and the folder stays`, async () => {
    const b = bench();
    const path = await b.settled(b.first);
    const commit = next(b);
    const row = b.folder();
    const again = stop(b);
    await assert.rejects(b.look(commit), { temporary: true, message: reason });
    again();
    assert.deepEqual(b.folder(), row);
    assert.equal(memory.id(path), b.first);
    assert.equal(b.making.asked.length, 1);
    assert.equal((await b.look(commit)).path, path);
  });

test("Without an answer about a folder that is read, no other look joins", async () => {
  const b = bench();
  const { path } = await b.look(b.first);
  for (const question of ["statusOf", "placeOf"] as const) {
    const again = memory.fail("slow", question);
    await assert.rejects(b.look(b.first), /could not read the reading folder/);
    again();
  }
  assert.equal((await b.look(b.first)).path, path);
});

test("A move whose answer was lost counts, and one that nobody can judge does not", async () => {
  const state = { fails: false, moves: true };
  const b = answering({
    async detachAt(path, commit) {
      if (state.moves) await memory.git.detachAt(path, commit);
      if (state.fails) throw Error("private");
    },
  });
  const path = await b.settled(b.first);
  state.fails = true;
  const commit = next(b);
  const look = await b.look(commit);
  assert.equal(look.path, path);
  b.over(look);
  // Git cannot say where the folder is after that.
  const list = () => memory.fail("slow", "worktrees");
  let again = () => {};
  const stop = memory.onAsk((name) => {
    if (name === "countBeyond") queueMicrotask(() => (again = list()));
  });
  await assert.rejects(b.look(next(b)), /could not read the reading folder/);
  stop();
  again();
  assert.equal(b.folder()!.path, path);
  // It refused, so the folder is a normal worktree now.
  const last = next(b);
  state.moves = false;
  const { head } = (await memory.git.worktrees(b.root)).get(path)!;
  state.fails = true;
  const wait = b.look(last);
  await assert.rejects(wait, /could not prepare/);
  assert.notEqual(b.folder()!.path, path);
  assert.equal(memory.id(path), head);
});

test("A move that stopped halfway leaves the folder for the next look", async () => {
  const state = { halfway: false };
  const b = answering({
    async detachAt(path, commit) {
      if (state.halfway) {
        b.write(path, { "one.txt": "half\n" });
        throw Error("private");
      }
      await memory.git.detachAt(path, commit);
    },
  });
  const path = await b.settled(b.first);
  state.halfway = true;
  await assert.rejects(b.look(next(b)), {
    temporary: true,
    message: /could not move/,
  });
  assert.equal(b.folder()!.path, path);
});

test("A folder that changed between the check and the start is not used", async () => {
  const changes: [(b: Bench, path: string) => void, RegExp][] = [
    [(b, path) => memory.checkout(path, { detach: next(b) }), /changed/],
    [(_, path) => memory.checkout(path, { create: "mine" }), /changed/],
    [
      (b, path) => b.state.agents.push({ id: "own", status: "running", path }),
      /changed/,
    ],
    [(b) => void b.state.workspaces.pop(), /does not list/],
    [(b) => void (b.state.down = ["orca"]), /could not check Orca/],
  ];
  for (const [change, reason] of changes) {
    const b = bench();
    const path = await b.settled(b.first);
    const before = () => change(b, path);
    await assert.rejects(b.look(b.first, { before }), {
      temporary: true,
      message: reason,
    });
  }
});

test("A removal and a start never overlap", async () => {
  const b = bench();
  const path = await b.settled(b.first);
  let finish = () => {};
  const removal = alone(path, async () => {
    await new Promise<void>((resolve) => (finish = resolve));
    memory.removeWorktree(b.root, path);
    b.stores.reading.forgetPath(path);
  });
  const look = b.look(b.first);
  // It waits, so it asked nothing about the folder yet.
  memory.asked();
  await new Promise(setImmediate);
  assert.deepEqual(memory.asked(), []);
  finish();
  await removal;
  assert.notEqual((await look).path, path);
  // The other way around: the removal waits for the start.
  const { path: now } = b.folder()!;
  b.over(await look);
  const count = () => b.stores.projects.allAssignments().length;
  const before = count();
  let seen = Promise.resolve(0);
  await b.look(b.first, {
    before: () => void (seen = alone(now!, async () => count())),
  });
  assert.equal(await seen, before + 1);
  // Nor with the first start in a new folder.
  const c = bench();
  let none = Promise.resolve(0);
  await c.look(c.first, {
    before: () =>
      void (none = alone(
        c.folder()!.path!,
        async () => c.stores.projects.allAssignments().length,
      )),
  });
  assert.equal(await none, 1);
});

test("What one agent of the project did elsewhere, or before, does not count for the folder", async () => {
  const b = bench();
  const path = await b.settled(b.first);
  b.state.agents.push({ id: "own", status: "running", path: b.root });
  // This start is saved already, as when the page sends it again.
  const requestId = crypto.randomUUID();
  b.stores.garden.looks.add({
    ...{ id: requestId, projectId: b.project.id, pulls: [] },
    ...{ createdAt: new Date().toISOString(), state: { kind: "waiting" } },
  });
  b.launched("cleanup-finder", { requestId, worktreeId: path, agent: false });
  const commit = next(b);
  const seen = await b.place(commit, requestId);
  assert.equal(seen!.path, path);
  assert.equal(seen!.agents.length, 1);
  assert.equal(memory.id(path), commit);
});

test("An agent that still works after its look is over keeps the folder in place", async () => {
  const b = bench();
  const look = await b.look(b.first);
  b.over(look);
  b.state.agents[0].status = "running";
  assert.equal((await b.look(next(b))).path, undefined);
  assert.equal(memory.id(look.path!), b.first);
});

test("The agent of a look that also publishes something keeps every look out", async () => {
  const b = bench();
  const look = await b.look(b.first);
  assert.ok(
    b.stores.projects.reservePublication(
      {
        ...{ requestId: crypto.randomUUID(), sourceId: b.root },
        ...{ agentId: "agent-" + look.requestId, status: "started" },
        ...{ createdAt: new Date().toISOString(), previousUpdate: "" },
      },
      "one",
    ),
  );
  assert.equal((await b.look(b.first)).path, undefined);
});

test("Looks do not read together once an agent took the first branch of the folder again", async () => {
  const b = bench();
  const { path } = await b.look(b.first);
  memory.checkout(path!, b.folder()!.branch);
  assert.equal((await b.look(b.first)).path, undefined);
  assert.equal(b.folder()!.path, path);
});

test("A folder that is gone while a look works there does not stop the next one", async () => {
  const b = bench();
  const { path } = await b.look(b.first);
  rmSync(path!, { recursive: true });
  const look = await b.look(b.first);
  assert.ok(look.path && look.path !== path);
});

test("A folder that Git does not list is left as it is, also with its files", async () => {
  const hidden = new Set<string>();
  const b = answering({
    worktrees: async (root) =>
      new Map(
        [...(await memory.git.worktrees(root))].filter(
          ([path]) => !hidden.has(path),
        ),
      ),
  });
  const path = await b.settled(b.first);
  hidden.add(path);
  const look = await b.look(next(b));
  assert.ok(look.path && look.path !== path);
  assert.equal(memory.id(path), b.first);
});

test("A folder without its .git file is left as it is, whatever Git says", async () => {
  const b = bench();
  const path = await b.settled(b.first);
  rmSync(path + "/.git", { recursive: true });
  const again = memory.fail("slow", "sharedFolderOf");
  const look = await b.look(b.first);
  again();
  assert.ok(look.path && look.path !== path);
});

test("A computer that is away starts nothing, and the row stays", async () => {
  const b = bench();
  await b.settled(b.first);
  const computer = "computer-1a2b3c4d";
  const row = { ...b.folder()!, path: `${computer}:/srv/trees/reading` };
  b.stores.reading.save(row);
  b.state.away = [
    { computer, tool: "paseo", reason: "The other computer is away." },
  ] as typeof b.state.away;
  await assert.rejects(b.look(b.first), {
    temporary: true,
    message: "Nothing was started. The other computer is away.",
  });
  assert.deepEqual(b.folder(), row);
});

test("When Git reads only a part of the folder, that is neither empty nor as the commit", async () => {
  let isPartial = false;
  let moves = true;
  const b = answering({
    statusOf: async (path) => ({
      ...(await memory.git.statusOf(path)),
      ...(isPartial && { partial: true }),
    }),
    async detachAt(path, commit) {
      if (moves) return memory.git.detachAt(path, commit);
      isPartial = true;
      throw Error("private");
    },
  });
  const look = await b.look(b.first);
  isPartial = true;
  assert.equal((await b.look(b.first)).path, undefined);
  b.over(look);
  const other = await b.look(b.first);
  assert.ok(other.path && other.path !== look.path);
  b.over(other);
  isPartial = false;
  moves = false;
  await assert.rejects(b.look(next(b)), /could not move/);
  assert.equal(b.folder()!.path, other.path);
});

test("A folder that is at the commit already is not moved", async () => {
  const b = bench();
  const path = await b.settled(b.first);
  memory.asked();
  assert.equal((await b.look(b.first)).path, path);
  assert.ok(!memory.asked().some((a) => a.name === "detachAt"));
});

test("A failed move that left the folder elsewhere, or on its first branch, starts nothing", async () => {
  const state = { to: "", fails: false };
  const b = answering({
    async detachAt(path, commit) {
      if (state.to || !state.fails)
        await memory.git.detachAt(path, state.to || commit);
      if (state.fails) throw Error("private");
    },
  });
  // The creation branch stays there, at the commit.
  state.fails = true;
  await assert.rejects(b.look(b.first), /could not prepare/);
  const { path } = b.folder()!;
  await assert.rejects(b.look(b.first), /could not move/);
  assert.equal(b.folder()!.path, path);
  state.to = next(b);
  await assert.rejects(b.look(next(b)), /could not move/);
  assert.equal(b.folder()!.path, path);
});
