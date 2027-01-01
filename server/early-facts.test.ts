import "../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { launchBranch } from "../shared/launch.ts";
import { type Early } from "../shared/schema/early.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { withServices } from "../shared/services.ts";
import { folder } from "../testing/folder.ts";
import { createEarly, createUpdates } from "./early-updates.ts";
import { createJoining } from "./early.ts";
import { startRef } from "./git-joins.ts";
import { startsNow } from "./reviews.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { ownStart } from "./own-changes.ts";
import { createStepCheck } from "./plans-steps.ts";
import { memory } from "./repositories.fixture.ts";

// What Ducky reads about an early start, without a server. Everything around it is false.

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function home() {
  const [github, root] = [folder("github"), folder("app")];
  const files = (path: string, texts: Record<string, string>) => {
    for (const [name, text] of Object.entries(texts))
      writeFileSync(join(path, name), text);
    memory.add(path);
    return memory.commit(path, Object.keys(texts).join());
  };
  memory.init(github);
  files(github, { "base.ts": "base" });
  memory.init(root, "git@github.com:example/app.git");
  memory.connect(root, github);
  memory.fetch(root);
  memory.setDefault(root, "main");
  const main = "origin/main";
  return {
    ...{ files, github, main, root },
    latest: () => memory.id(root, main),
    // Another commit of the default branch, which this Mac has.
    land(texts: Record<string, string>) {
      const commit = files(github, texts);
      memory.fetch(root);
      return commit;
    },
    tree(name: string, from = main) {
      const path = join(folder("tree"), "tree");
      mkdirSync(join(path, ".."), { recursive: true });
      memory.addWorktree(root, path, { create: name, from });
      return path;
    },
    project: {
      ...withServices({
        ...{ id: "app", sourceId: root, workspaceId: "w", workspaceName: "" },
        ...{ tasks: { tracker: "github" as const }, name: "app" },
        repository: "example/app",
      }),
      ...{ root, workspace: "w" },
    },
  };
}

const catalog = (more: Partial<Catalog> = {}) =>
  ({ agents: [], working: [], errors: [], absent: [], ...more }) as Catalog;

// Two steps whose code is ready, each on the branch of its launch.
function joining(second: Record<string, string> = { "b.ts": "two" }) {
  const h = home();
  const one = h.tree(launchBranch(uuid(1)));
  const two = h.tree(launchBranch(uuid(2)));
  h.files(one, { "a.ts": "one" });
  h.files(two, second);
  const reviewed = new Map([
    [uuid(1), memory.id(one)],
    [uuid(2), memory.id(two)],
  ]);
  const tries: string[] = [];
  const { joinStart } = createJoining(
    {
      git: {
        ...memory.git,
        tryJoin: (cwd, ours, theirs, base) => {
          tries.push(theirs);
          return memory.git.tryJoin(cwd, ours, theirs, base);
        },
      },
    } as Parameters<typeof createJoining>[0],
    {
      projects: {
        assignment: (id: string) => ({
          ...{ workspaceId: "place-" + id, orchestrator: "paseo" },
        }),
        allAssignments: () => [],
        publications: () => [],
        checkoutsOf: () => [],
      },
      workflows: {
        run: (id: string) => ({ local: { commit: reviewed.get(id) } }),
        stacks: () => false,
      },
    } as unknown as Parameters<typeof createJoining>[1],
  );
  const start = async (ids = [1, 2], known = catalog()) => {
    const answer = await joinStart(
      uuid(9),
      ids.map((n) => ({ id: uuid(n), taskId: "task-" + n, title: "T" + n })),
      ...([h.main, h.project, known] as const),
    );
    return "kind" in answer ? answer : answer.early;
  };
  const fromOf = async (...given: Parameters<typeof start>) => {
    const early = await start(...given);
    assert.ok(early && "from" in early, JSON.stringify(early));
    return early.from.map((f) => f.commit);
  };
  return { ...h, fromOf, one, reviewed, start, tries, two };
}

test("The start takes the last commit only when nothing else can be meant", async () => {
  const j = joining();
  const first = j.reviewed.get(uuid(1))!;
  const later = j.files(j.one, { "a.ts": "better" });
  assert.deepEqual(await j.fromOf([1]), [later]);
  // Its tool does not say whether an agent still works.
  for (const more of [{ errors: ["paseo"] }, { absent: ["paseo"] }] as const)
    assert.deepEqual(await j.fromOf([1], catalog(more as never)), [first]);
  // Two branches fit its launch.
  memory.branch(j.root, launchBranch(uuid(1)) + "-2", later);
  assert.deepEqual(await j.fromOf([1]), [first]);
  memory.deleteRef(j.root, "refs/heads/" + launchBranch(uuid(1)) + "-2");
  // The branch does not have the reviewed commit any more.
  memory.reset(j.one, j.main);
  j.files(j.one, { "other.ts": "other" });
  assert.deepEqual(await j.fromOf([1]), [first]);
});

test("The start is kept, and code that the default branch has adds nothing", async () => {
  const j = joining();
  const both = await j.start();
  assert.ok(both && "start" in both);
  assert.equal(memory.id(j.root, startRef(uuid(9))), both.start);
  // GitHub does not say yet that the first one is merged.
  memory.setRef(j.root, "refs/remotes/origin/main", memory.id(j.one));
  const rest = await j.start();
  assert.ok(rest && "start" in rest);
  assert.ok(await memory.git.contains(j.root, rest.start, memory.id(j.two)));
  assert.equal(await j.start([1]), undefined);
  j.tries.length = 0;
  memory.setRef(j.root, "refs/remotes/origin/main", rest.start);
  assert.equal(await j.start(), undefined);
  assert.deepEqual(j.tries, []);
});

test("Code that conflicts is tried again only when one of the commits moved", async () => {
  const j = joining({ "a.ts": "two" });
  const note =
    "The code of “T2” conflicts with other code that this step needs, so it waits for the merges.";
  assert.deepEqual(await j.start(), { kind: "waiting", note });
  const count = j.tries.length;
  assert.deepEqual(await j.start(), { kind: "waiting", note });
  assert.equal(j.tries.length, count);
  j.files(j.two, { "a.ts": "one" });
  const early = await j.start();
  assert.ok(early && "start" in early);
});

test("A step that changed nothing holds back nobody", async () => {
  const { project } = home();
  const step = (key: string, state: object, after: object[] = []) => ({
    ...{ key, after, state, taskId: key, title: key },
    launch: { requestId: key },
  });
  const check = (state: object, run?: object) =>
    createStepCheck(
      {
        roadmaps: {
          get: () => ({
            state: { kind: "running" },
            steps: [
              step("one", state),
              step("two", { kind: "waiting" }, [
                { step: "one", until: "code" },
              ]),
            ],
          }),
        },
        splits: { get: () => undefined },
        workflows: { run: () => run },
        projects: { assignment: () => undefined },
      } as unknown as Parameters<typeof createStepCheck>[0],
      () => assert.fail("nothing to ask"),
    )({ roadmap: "plan", step: "two" } as never, project, catalog());
  assert.deepEqual(await check({ kind: "done" }), {
    ...{ kind: "ready", commits: [], early: [] },
  });
  assert.equal((await check({ kind: "working" })).kind, "waiting");
});

// A task that started from the first commit of `below`, which `merged` brings to the
// default branch. With `two`, it also started from another task.
function updating(merged: "squash" | "merge" | "rebase", two = false) {
  const h = home();
  const below = h.tree("below");
  const first = h.files(below, { "a.ts": "one" });
  const other = h.tree("other");
  const second = two ? h.files(other, { "c.ts": "one" }) : undefined;
  const start = second ? memory.join(below, second) : first;
  // Each task has only its own commit.
  memory.reset(below, first);
  const path = h.tree("early", start);
  const head = h.files(path, { "b.ts": "two" });
  const fromOf = (commit: string): Early["from"] => [
    { id: uuid(1), taskId: "task", title: "Below", commit },
  ];
  const from = [first, ...(second ? [second] : [])].flatMap(fromOf);
  const early: Early = { start, depth: 1, from };
  memory.setOrigin(h.github, "git@github.com:example/app.git");
  memory.connect(h.github, h.root);
  memory.fetch(h.github);
  // Somebody else merged something before.
  if (merged === "rebase") h.files(h.github, { "before.ts": "before" });
  const mergeOf = (branch: string, name: string) => {
    if (merged === "merge") return memory.join(h.github, "origin/" + branch);
    if (merged === "squash") return h.files(h.github, { [name]: "one" });
    const tree = join(folder("land"), "tree");
    memory.addWorktree(h.github, tree, {
      ...{ create: "land-" + branch, from: "origin/" + branch },
    });
    const base = memory.id(h.root, h.main);
    memory.reset(h.github, memory.replay(tree, "main", base));
    return memory.id(h.github, "main");
  };
  const commit = mergeOf("below", "a.ts");
  const commits = [commit, ...(two ? [mergeOf("other", "c.ts")] : [])];
  memory.fetch(h.root);
  const started = new Set<string>();
  const facts = {
    pull: { number: 7, state: "MERGED" as string },
    merge: { base: "main", commit: commit as string | undefined },
  };
  const { lastSent, readEarlier, readUpdate } = createEarly(
    {
      git: memory.git,
      readMerge: async () => facts.merge,
    } as unknown as Parameters<typeof createEarly>[0],
    {
      projects: {
        assignment: (id: string) => started.has(id) || undefined,
        checkoutsOf: () => [],
      },
      branches: { of: () => undefined },
      roadmaps: { list: () => [] },
      workflows: { run: () => ({}) },
    } as unknown as Parameters<typeof createEarly>[1],
    {
      branchesFor: async () => ["below"],
      readPull: async () => facts.pull,
    } as unknown as Parameters<typeof createEarly>[2],
  );
  const runOf = (known = early) =>
    ({ early: known, local: { commit: head } }) as unknown as Run;
  const read = async (known = early) => {
    const update = await readUpdate(
      runOf(known),
      { kind: "merged", commits, main: h.latest() },
      ...([h.project, "early"] as const),
    );
    assert.ok(update !== "unread");
    return update;
  };
  const sent = (
    way: "merge" | "replay",
    more: Partial<NonNullable<Early["sends"]>[number]> = {},
  ): Early => {
    const requestId = uuid(20);
    started.add(requestId);
    const at = "2026-03-10T10:00:00.000Z";
    return {
      ...early,
      sends: [
        {
          ...{ requestId, at, by: "author", way, conflicts: [] },
          ...{ onto: h.latest(), head, ...more },
        },
      ],
    };
  };
  return {
    ...h,
    ...{ commit, early, facts, fromOf, head, lastSent, path },
    ...{ read, runOf, sent, start, started },
    earlier: () => readEarlier({ id: uuid(5), early }, h.project),
  };
}

test("The changes of a task begin where its branch left the merged code", async () => {
  const u = updating("squash");
  const base = await memory.git.mergeBase(u.root, u.main, u.head);
  const startAt = (commit: string, early: Early = u.early) =>
    ownStart(memory.git, u.root, { base: "main", commit, early });
  assert.equal(await startAt(u.head), u.start);
  // A merge keeps the earlier commits, so only the end says that they do not count.
  const head = memory.join(u.path, u.main);
  assert.equal(await startAt(head), u.start);
  const end = {
    ...{ at: "2026-03-10T10:00:00.000Z", onto: u.latest(), commit: head },
    ...{ way: "merge" as const, conflicts: [] },
  };
  assert.equal(await startAt(head, { ...u.early, end }), u.latest());
  // A commit from before the end keeps its start.
  assert.equal(await startAt(u.head, { ...u.early, end }), u.start);
  // Somebody took the earlier code out of the branch.
  memory.reset(u.path, base);
  const other = u.files(u.path, { "b.ts": "two" });
  assert.equal(await startAt(other), base);
});

test("An early start belongs to the branch of its launch, in its project", () => {
  const { early, project, root } = updating("squash");
  const at = (known: object, sourceId = root) =>
    startsNow({
      projects: { list: () => [project] },
      workflows: {
        early: () => [{ id: uuid(5), projectId: "app", early: known }],
      },
    } as unknown as Parameters<typeof startsNow>[0])(
      sourceId,
      launchBranch(uuid(5)) + "-2",
    );
  assert.equal(at(early), early);
  assert.equal(at(early, "/another"), undefined);
});

test("A merge counts only once this Mac has its commit", async () => {
  const u = updating("squash");
  // GitHub knows the merge before its commit.
  u.facts.merge = { base: "main", commit: undefined };
  assert.deepEqual(await u.earlier(), {
    kind: "waits",
    note: "Its code is ready. It waits for the merge of “Below”.",
  });
  // A fetch that works, and still lacks it.
  u.facts.merge = { base: "main", commit: "a".repeat(40) };
  assert.deepEqual(await u.earlier(), {
    kind: "waits",
    note: "Its code is ready. This Mac does not have the merge of “Below” yet.",
  });
});

test("A message that never started counts for nothing", async () => {
  const u = updating("squash");
  const early = u.sent("replay");
  assert.equal(u.lastSent(u.runOf(early))?.requestId, uuid(20));
  assert.equal((await u.read(early)).lastBy, "author");
  u.started.clear();
  assert.equal(u.lastSent(u.runOf(early)), undefined);
  assert.equal((await u.read(early)).lastBy, undefined);
});

test("A squash needs a replay, and the branch must lose the earlier code", async () => {
  const u = updating("squash");
  assert.deepEqual(await u.read(), {
    ...{ head: u.head, isDone: false, lastBy: undefined },
    ...{ reached: undefined, hadConflict: [] },
    next: { onto: u.latest(), way: "replay", conflicts: [] },
  });
  // Its agent merged instead, so the commits of the earlier task are still there.
  memory.join(u.path, u.main);
  assert.equal((await u.read(u.sent("replay"))).isDone, false);
  // The owner may do the same by hand.
  const byHand = await u.read();
  assert.deepEqual([byHand.next.way, byHand.isDone], ["merge", true]);
});

for (const two of [false, true])
  for (const merged of ["merge", "rebase"] as const)
    test(`A ${merged} of ${two ? "two tasks" : "one task"} says how the branch gets their code`, async () => {
      const u = updating(merged, two);
      const way = merged === "merge" ? "merge" : "replay";
      const found = await u.read();
      assert.deepEqual(
        [found.isDone, found.next],
        [false, { onto: u.latest(), way, conflicts: [] }],
      );
      if (way === "merge") memory.join(u.path, u.main);
      else memory.replay(u.path, u.main, u.start);
      const { isDone, reached } = await u.read(u.sent(way));
      assert.deepEqual([isDone, reached], [true, u.latest()]);
      const own = await memory.git.statusSince(
        ...([u.root, u.latest(), memory.id(u.path)] as const),
      );
      assert.deepEqual(
        own.map((f) => f.path),
        ["b.ts"],
      );
    });

test("The agent can correct its work in new commits, but not replace the merged code", async () => {
  const u = updating("squash");
  const sent = u.sent("replay");
  memory.replay(u.path, u.main, u.start);
  u.files(u.path, { "b.ts": "it fits" });
  assert.equal((await u.read(sent)).isDone, true);
  memory.reset(u.path, u.start);
  u.files(u.path, { "b.ts": "again" });
  assert.equal((await u.read(sent)).isDone, false);
});

test("A branch without the work of the task is never up to date", async () => {
  const u = updating("squash");
  memory.reset(u.path, u.main);
  assert.equal((await u.read(u.sent("replay"))).isDone, false);
  const m = updating("merge");
  memory.reset(m.path, m.main);
  m.files(m.path, { "c.ts": "something else" });
  assert.equal((await m.read(m.sent("merge"))).isDone, false);
});

test("A start that joined several tasks can be replayed by hand", async () => {
  const u = updating("merge");
  // No branch has the commit that it started from.
  const start = memory.commitOn(u.root, u.start, "Start");
  memory.reset(u.path, start);
  const own = u.files(u.path, { "b.ts": "two" });
  const early = { ...u.early, start };
  assert.equal((await u.read(early)).next.way, "merge");
  memory.replay(u.path, u.main, start);
  assert.notEqual(memory.id(u.path), own);
  const update = await u.read(early);
  assert.deepEqual([update.next.way, update.isDone], ["replay", true]);
});

test("A commit that already moved stays, also when another one looks the same", async () => {
  const h = home();
  const path = h.tree("early");
  const [first, second] = ["a.ts", "b.ts"].map((name) => {
    writeFileSync(join(path, name), "one");
    memory.add(path);
    return memory.commit(path, "Work", 1_700_000_000);
  });
  const moved: string[] = [];
  const { finish } = createUpdates(
    { git: memory.git } as Parameters<typeof createUpdates>[0],
    {
      local: {
        findings: () => [],
        reviews: () => [{ commit: first }],
        reports: () => [],
        moveCommits: (_: string, to: Map<string, string>) =>
          moved.push(...to.keys()),
      },
      projects: {
        list: () => [h.project],
        assignment: () => undefined,
        checkoutsOf: () => [],
      },
      workflows: {
        run: () => ({ projectId: "app", early: {}, local: { commit: second } }),
        change: () => {},
      },
    } as unknown as Parameters<typeof createUpdates>[1],
    { startLocal: () => assert.fail("nothing to start") },
  );
  const end = { onto: h.latest(), commit: second, conflicts: [] };
  assert.ok(await finish({ id: uuid(5) } as Run, { ...end, way: "replay" }));
  assert.deepEqual(moved, []);
});

test("The second message keeps the commit of the first one", async () => {
  const u = updating("squash");
  const early = u.sent("replay", { by: "fixer", conflicts: ["a.ts"] });
  const onto = u.latest();
  u.land({ "later.ts": "later" });
  const { next } = await u.read(early);
  assert.deepEqual(next, { onto, way: "replay", conflicts: ["a.ts"] });
});
