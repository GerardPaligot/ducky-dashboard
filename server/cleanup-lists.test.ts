import "../testing/setup.ts";
import assert from "node:assert/strict";
import { link } from "./prepared.fixture.ts";
import { test, type TestContext } from "node:test";
import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  type Worktree,
  type WorktreeSizes,
} from "../shared/schema/worktrees.ts";
import { launchBranch } from "../shared/launch.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { openStores } from "./storage/index.ts";
import { memory } from "./repositories.fixture.ts";
import { type Services } from "./services.ts";
import { createOutcomes } from "../services/github/outcomes.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";
import { openProgress } from "./storage/progress.ts";
import { withServices } from "../shared/services.ts";
import {
  old,
  inMemory,
  pull,
  fixture,
  type Fixture,
  until,
  serve,
  confirm,
  kept,
  owned,
  paths,
} from "./cleanup.fixture.ts";

test("A worktree says the other name of its branch", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const other = f.add("other");
  const { find } = await serve(t, f);
  const stores = openStores(join(f.tmp, "db.sqlite"));
  t.after(() => stores.close());
  stores.branches.save({
    ...{ launch: randomUUID(), sourceId: f.root, local: "topic" },
    ...{ repository: "example/app", remote: "feature/input" },
    ...{ refused: [], pulls: [], at: new Date(0).toISOString() },
  });
  assert.equal((await find(path)).remote, "feature/input");
  assert.equal((await find(other)).remote, undefined);
});

test("The branch of a launch names its task when its folder has another path", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete");
  const { requestId } = f.launched("/elsewhere", { taskId: "1" });
  // A tool can add a number to it.
  const paths = ["", "-2", "-2-fix"].map((end) => {
    const path = join(f.tmp, "moved" + end);
    f.on.addWorktree(f.root, path, { create: launchBranch(requestId) + end });
    return path;
  });
  const rows = await (await f.start()).findAll(...paths);
  assert.deepEqual(
    rows.map((row) => row.taskIds),
    [["1"], ["1"], []],
  );
  assert.equal(rows[1].reason, "task-complete");
});

test("The first task of a reused agent still counts", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete").set("2", "open");
  // Ducky did not launch these agents, so only their tool names the first task.
  const paths = ["1", "2"].map((first) => {
    const path = f.add("first-" + first);
    const id = "reused-" + first;
    const row = { workspaceId: id, name: id, project: "App", cwd: path };
    f.paseo.workspaces.push(row);
    f.paseo.agents.push(
      f.agent(id, path, { workspaceId: id, labels: { asana: first } }),
    );
    f.launched(path, { agentId: id, existingAgentId: id, taskId: "1" });
    return path;
  });
  const rows = await (await f.start()).findAll(...paths);
  assert.deepEqual(
    rows.map((w) => [w.group, w.reason, w.taskIds?.sort()]),
    [
      ["safe", "task-complete", ["1"]],
      ["active", undefined, ["1", "2"]],
    ],
  );
});

test("The branch of a run from outside a project names its task", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete");
  const requestId = crypto.randomUUID();
  const run = {
    ...{ requestId, taskId: "1", profile: "auto" as const },
    ...{ orchestrator: "paseo" as const, provider: "codex" as const },
    instructions: "",
  };
  assert.ok(f.store.reserveGlobal(run, "digest", old.toISOString()));
  const paths = ["", "-2"].map((end) =>
    f.add(launchBranch(requestId) + end, 0, join(f.tmp, "run" + end)),
  );
  for (const row of await (await f.start()).findAll(...paths))
    assert.deepEqual([row.reason, row.taskIds], ["task-complete", ["1"]]);
});

test("A pull request that an agent had before still counts", async (t) => {
  const f = owned(t);
  f.pulls.set(8, "MERGED").set(9, "OPEN");
  const progress = openProgress(f.dbPath);
  t.after(() => progress.close());
  const paths = [8, 9].map((number) => {
    const url = "https://github.com/example/app/pull/" + number;
    progress.rememberPull("at-had-" + number, url);
    return f.add("had-" + number);
  });
  const rows = await (await f.start()).findAll(...paths);
  assert.deepEqual(
    rows.map((w) => [w.group, w.reason]),
    [
      ["safe", "pr-merged"],
      ["active", undefined],
    ],
  );
});

test("Each worktree says why it stays, and names all its pull requests", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete").set("2", "open");
  f.pulls.set("later", "MERGED").set("done", "MERGED").set(5, "MERGED");
  // The branch went on after this merge.
  const before = new Date(old.getTime() - 86_400_000).toISOString();
  const url = "https://github.com/Example/App/pull/3";
  f.details.set("later", { closedAt: before, url });
  const pull = (number: number) => [
    "https://github.com/example/app/pull/" + number,
  ];
  const expected: [string, Partial<Assignment>, unknown[], RegExp?][] = [
    ["done", {}, ["safe", pull(101)]],
    [
      "later",
      { taskId: "2" },
      ["active", ["https://github.com/example/app/pull/3"]],
      /task is not complete/,
    ],
    ["busy", { prNumber: 5 }, ["active", pull(5)], /agent is working/],
    [
      "linked",
      { prNumber: 5, taskId: "1" },
      ["active", pull(5)],
      /project in Ducky/,
    ],
    ["files", { prNumber: 5 }, ["risk", pull(5)], /files.*not committed/],
    ["commits", { prNumber: 5 }, ["risk", pull(5)], /commits.*not on GitHub/],
  ];
  const paths = expected.map(([name, launch]) => {
    const path = f.add(name, name === "commits" ? 1 : 0);
    if (Object.keys(launch).length) f.launched(path, launch);
    return path;
  });
  f.write(paths[4], "new");
  f.paseo.agents.push(f.agent("one", paths[2], { status: "running" }));
  link(f.dbPath, [
    withServices({
      sourceId: f.root,
      workspaceId: paths[3],
      name: "App",
      workspaceName: "Linked",
      repository: "example/app",
      tasks: { tracker: "asana", kind: "project", id: "8" },
    }),
  ]);
  const gone = f.add("gone");
  rmSync(gone, { recursive: true });
  const { findAll, remove } = await f.start();
  const [main, missing, ...rows] = await findAll(f.root, gone, ...paths);
  assert.equal(main.pulls, undefined);
  assert.deepEqual(missing.pulls, []);
  for (const [i, [name, , wanted, refusal]] of expected.entries()) {
    const row = rows[i];
    assert.deepEqual([row.group, row.pulls], wanted, name);
    if (!refusal) continue;
    const { reason } = await remove(confirm(row));
    assert.match(reason!, refusal, name);
    assert.match(reason!, / Ducky kept this worktree\.$/, name);
  }
});

test("After a merge, Ducky checks the worktrees again and the merge does not wait", async (t) => {
  const f = owned(t);
  const url = "https://github.com/example/app/pull/5";
  const [author, reviewer, fixer] = ["author", "reviewer", "fixer"].map((n) =>
    f.add(n),
  );
  f.write(fixer, "new");
  f.launched(reviewer, { prNumber: 5 });
  f.launched(fixer, { prNumber: 5 });
  f.pulls.set("author", "OPEN").set(5, "OPEN");
  f.details.set("author", { number: 5, url });
  let state = "OPEN";
  const facts = {
    url,
    head: f.base,
    base: "main",
    closes: [],
    methods: ["merge"],
  };
  const { post, findAll, known } = await f.start({
    readMergeFacts: async () => ({ ...facts, state }) as never,
    readOpenPR: async () =>
      ({
        ...{ headRefOid: f.base, baseRefName: "main", mine: true },
        ...{ ci: "passed", mergeState: "allowed" },
      }) as never,
    mergePull: async () => {
      state = "MERGED";
      f.pulls.set("author", "MERGED").set(5, "MERGED");
    },
    settleMerge: () => {},
  });
  // Ducky gives GitHub two seconds to know about the merge.
  const later = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", ((run: () => void, ms?: number) =>
    later(run, ms === 2_000 ? 20 : ms)) as typeof later);
  const paths = [author, reviewer, fixer];
  assert.deepEqual(
    (await findAll(...paths)).map((w) => w.group),
    ["active", "active", "active"],
  );

  // The check waits here, until the test lets it go on.
  const { run } = f.github;
  let free = () => {};
  const gate = new Promise<void>((resolve) => (free = resolve));
  f.github.run = async (...args) => {
    await gate;
    return run(...args);
  };
  const merge = async (head = f.base) =>
    (await post("merge", { url, head, base: "main", method: "merge" })).status;
  assert.equal(await merge("b".repeat(40)), 409);
  assert.equal((await known()).checking, false);
  assert.equal(await merge(), 200);
  assert.equal((await known()).checking, true);
  free();
  const { list } = await until(known, ({ checking }) => !checking);
  const rows = paths.map((id) => list!.worktrees.find((w) => w.id === id)!);
  assert.deepEqual(
    rows.map((w) => [w.group, w.pulls]),
    [
      ["safe", [url]],
      ["safe", [url]],
      ["risk", [url]],
    ],
  );
  assert.equal(rows[2].files, 1);
  // The merge removes nothing.
  assert.ok(paths.every(existsSync));

  f.paseo.down = true;
  assert.equal(await merge(), 200);
  const after = await until(known, ({ checking }) => !checking);
  assert.deepEqual(after.list, list);
});

const denied = Object.assign(Error("secret"), {
  stderr: "GraphQL: Could not resolve to a Repository with the name",
});

// Whether each of them hides something only for now, so that the last list stays.
const outages: [string, boolean, (f: ReturnType<typeof owned>) => unknown][] = [
  ["an agent tool is down", true, (f) => (f.orca.down = true)],
  [
    "an agent tool does not list its worktrees",
    true,
    (f) => {
      const { run } = f.paseo;
      f.paseo.run = async (args) => {
        if (args[0] === "worktree") throw Error("secret");
        return run(args);
      };
    },
  ],
  ["GitHub is down", true, (f) => (f.github.down = true)],
  [
    "GitHub does not say if a pull request is merged",
    true,
    (f) => f.failing.add("topic"),
  ],
  [
    "GitHub refuses the repository",
    false,
    (f) => (f.github.run = () => Promise.reject(denied)),
  ],
  [
    "the folder of a project is gone",
    false,
    (f) => rmSync(f.root, { recursive: true }),
  ],
];

for (const [name, stays, stop] of outages)
  test(`The last list ${stays ? "stays" : "is replaced"} when ${name}`, async (t) => {
    const f = owned(t);
    const path = f.add("topic");
    f.pulls.set("topic", "MERGED");
    const { list, find, known } = await f.start();
    assert.equal((await find(path)).group, "safe");
    const before = (await known()).list;
    stop(f);
    // The page that waits sees what there is now.
    const now = await list();
    assert.notDeepEqual(now, before);
    assert.deepEqual((await known()).list, stays ? before : now);
    // The tab of the project finds its reason with this.
    if (f.failing.has("topic"))
      assert.deepEqual(
        now.errors.map((e) => e.sourceIds),
        [[f.root]],
      );
  });

// Two projects with the same name, each with its own repository and page.
function neighbours() {
  const f = fixture(inMemory);
  const other = join(f.tmp, "other");
  f.on.init(other, "git@github.com:example/other.git");
  f.commit(other);
  f.paseo.projects.push({
    projectId: "other",
    name: "App",
    kind: "git",
    path: other,
  });
  const dbPath = join(f.tmp, "db.sqlite");
  const [mine, theirs] = link(
    dbPath,
    [
      { sourceId: f.root, repository: "example/app", id: "7" },
      { sourceId: other, repository: "example/other", id: "8" },
    ].map(({ sourceId, repository, id }) => ({
      ...{ sourceId, repository, workspaceId: sourceId },
      ...{ name: "App", workspaceName: "Base" },
      tasks: { tracker: "asana", kind: "project", id },
    })),
  );
  return { ...f, other, dbPath, mine: mine.id, theirs: theirs.id };
}

// What GitHub says about the first repository, and where its worktree is then.
const failures: [string, "safe" | "unknown", (url: string) => string][] = [
  [
    "does not answer",
    "safe",
    () => {
      throw Error("secret");
    },
  ],
  [
    "has a new name, which GitHub says each time",
    "unknown",
    (url) => url.replace("/app/", "/renamed/"),
  ],
];

for (const [name, group, answer] of failures)
  test(`The other projects still get their new list when a repository ${name}`, async (t) => {
    const f = neighbours();
    const mine = f.add("mine");
    const theirs = ["one", "two"].map((branch) => {
      const path = join(f.tmp, branch);
      f.on.addWorktree(f.other, path, { create: branch });
      return path;
    });
    const head = f.head(f.other);
    f.github.heads.set(head, [pull(head, { state: "MERGED" })]);
    let fails = false;
    const states: Record<string, string> = {
      ...{ mine: "MERGED", one: "MERGED", two: "OPEN" },
    };
    const readOutcomes = createOutcomes(async (_command, args) => {
      const repository = args
        .filter((arg) => /^(owner|name)=/.test(arg))
        .map((arg) => arg.split("=")[1])
        .join("/");
      const url = `https://github.com/${repository}/pull/1`;
      const row = (branch: string) => ({
        number: 1,
        title: "Topic",
        url: fails && repository === "example/app" ? answer(url) : url,
        state: states[branch],
        closedAt: new Date().toISOString(),
        isCrossRepository: false,
      });
      const wanted = args
        .at(-1)!
        .matchAll(/(p\d+): \w+\(headRefName: "(\w+)"/g);
      return {
        data: {
          repository: Object.fromEntries(
            [...wanted].map(([, key, branch]) => [
              key,
              { nodes: branch in states ? [row(branch)] : [] },
            ]),
          ),
        },
      };
    });
    const { list, known } = await serve(t, f, [f.root, f.other], f.dbPath, {
      readOutcomes,
    });
    const groups = async () => {
      const { worktrees } = (await known()).list!;
      return [mine, ...theirs].map(
        (id) => worktrees.find((w) => w.id === id)?.group,
      );
    };
    await list();
    assert.deepEqual(await groups(), ["safe", "safe", "waiting"]);
    fails = true;
    states.two = "MERGED";
    await list();
    assert.deepEqual(await groups(), [group, "safe", "safe"]);
  });

test(
  "A project lists its own worktrees, and does not wait for the others",
  { timeout: 30_000 },
  async (t) => {
    const f = neighbours();
    const topic = f.add("topic");
    const outer = f.add("outer");
    const inner = join(outer, "ignored", "inner");
    f.on.addWorktree(f.other, inner, { create: "inner" });
    const { readPublished } = sourcesOf(f.github.run);
    let answer = () => {};
    const silent = new Promise<void>((resolve) => (answer = resolve));
    t.after(() => answer());
    const asked: string[] = [];
    const { list, listOf, remove, run } = await serve(
      t,
      f,
      [f.root, f.other],
      f.dbPath,
      {
        readPublished: async (repository, wanted) => {
          asked.push(repository);
          if (repository === "example/other") await silent;
          return readPublished(repository, wanted);
        },
      },
    );
    const mine = await listOf(f.mine);
    assert.deepEqual(paths(mine.worktrees), [f.root, outer, topic].sort());
    assert.deepEqual(asked, ["example/app"]);
    assert.deepEqual(
      mine.worktrees.filter((w) => w.main).map((w) => w.id),
      [f.root],
    );
    // The quick list still covers every project.
    const around = mine.worktrees.find((w) => w.id === outer)!;
    assert.equal(around.group, "kept");
    assert.match(around.note ?? "", /inside it/);
    assert.equal((await remove(confirm(around), f.mine)).state, "stayed");
    // Its page shows the result.
    assert.equal((await run())?.place.projectId, f.mine);
    assert.ok(existsSync(inner));

    // The check of every project still waits, and that of this one does not.
    const all = list();
    assert.equal((await listOf(f.mine)).worktrees.length, 3);
    answer();
    const { worktrees } = await all;
    assert.equal(worktrees.length, 5);
    assert.deepEqual(
      new Set(worktrees.map((w) => w.project)),
      new Set(["App"]),
    );
    const theirs = await listOf(f.theirs);
    assert.deepEqual(paths(theirs.worktrees), [f.other, inner].sort());
    for (const w of theirs.worktrees) assert.deepEqual(w.sourceIds, [f.other]);
  },
);

test("The list of one project keeps the sizes of the others", async (t) => {
  const f = neighbours();
  const topic = f.add("topic");
  const {
    list,
    listOf,
    sizes: read,
  } = await serve(t, f, [f.root, f.other], f.dbPath);
  await list();
  const sizes = await until(read, ({ measuring }) => !measuring);
  const size = sizes.sizes[topic];
  assert.ok(size, String(size));

  assert.equal((await listOf(f.theirs)).status, 200);
  assert.equal((await read()).sizes[topic], size);
  // Its own list forgets it, once it is gone.
  f.on.removeWorktree(f.root, topic);
  assert.equal((await listOf(f.mine)).status, 200);
  assert.equal((await read()).sizes[topic], undefined);
});

test("A project whose worktrees cannot be listed gives the reason, not an empty list", async (t) => {
  const f = neighbours();
  f.add("topic");
  const { listOf } = await serve(t, f, [f.root, f.other], f.dbPath);
  rmSync(join(f.other, ".git"), { recursive: true });
  const failed = await listOf(f.theirs);
  assert.equal(failed.status, 502);
  assert.match(failed.error ?? "", /could not list its worktrees/);
  assert.equal((await listOf(f.mine)).worktrees.length, 2);

  f.paseo.down = f.orca.down = true;
  const silent = await listOf(f.mine);
  assert.equal(silent.status, 502);
  assert.match(silent.error ?? "", /could not check Paseo and Orca/);
  assert.equal((await listOf(crypto.randomUUID())).status, 404);
});

test("Two projects of one repository list the same worktrees and name each other", async (t) => {
  const f = fixture(inMemory);
  const topic = f.add("topic");
  f.paseo.projects.push({
    projectId: "topic",
    name: "Topic",
    kind: "git",
    path: topic,
  });
  const dbPath = join(f.tmp, "db.sqlite");
  const linked = link(
    dbPath,
    [f.root, topic].map((sourceId, i) => ({
      ...{ sourceId, workspaceId: sourceId, repository: "example/app" },
      ...{ name: "App", workspaceName: "Base" },
      tasks: { tracker: "asana", kind: "project", id: String(7 + i) },
    })),
  );
  const { listOf } = await serve(t, f, [f.root, topic], dbPath);
  for (const { id } of linked) {
    const { worktrees } = await listOf(id);
    assert.deepEqual(paths(worktrees), [f.root, topic].sort());
    for (const { sourceIds } of worktrees)
      assert.deepEqual([...sourceIds].sort(), [f.root, topic].sort());
  }
});

test(
  "A check that began before a removal is not the answer after it",
  { timeout: 30_000 },
  async (t) => {
    const f = fixture(inMemory);
    const path = f.add("topic");
    const { readPublished } = sourcesOf(f.github.run);
    let waiting: Promise<void> | undefined;
    let reached = () => {};
    const { find, list, remove } = await serve(t, f, undefined, undefined, {
      readPublished: async (...asked) => {
        const wait = waiting;
        waiting = undefined;
        if (wait) {
          reached();
          await wait;
        }
        return readPublished(...asked);
      },
    });
    const row = await find(path);
    let answer = () => {};
    waiting = new Promise((resolve) => (answer = resolve));
    t.after(() => answer());
    const started = new Promise<void>((resolve) => (reached = resolve));
    const before = list();
    await started;
    assert.equal((await remove(confirm(row))).state, "removed");
    const after = list();
    answer();
    assert.deepEqual(paths((await after).worktrees), [f.root]);
    // The earlier one had already read it.
    assert.deepEqual(paths((await before).worktrees), [f.root]);
  },
);

test("A finished task names a worktree that is in use, kept or missing, and changes nothing else", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete").set("2", "open");
  const busy = f.add("busy");
  f.paseo.agents.push(f.agent("one", busy, { status: "running" }));
  // Without an agent, and a month old.
  const plain = (name: string, path = join(f.tmp, name)) => {
    f.on.addWorktree(f.root, path, { create: name });
    return path;
  };
  const outer = plain("outer");
  plain("inner", join(outer, "ignored"));
  // The first task cannot be read, and this account cannot see the second.
  const unread = plain("unread");
  f.tasks.set("3", undefined);
  for (const taskId of ["2", "3", "4"]) f.launched(unread, { taskId });
  const merged = f.add("merged");
  f.pulls.set("merged", "MERGED");
  const recent = f.add("recent");
  plain("in", join(recent, "ignored"));
  const missing = plain("missing");
  rmSync(missing, { recursive: true });
  const locked = plain("locked");
  f.on.lock(f.root, locked);
  rmSync(locked, { recursive: true });
  const paths = [busy, outer, recent, missing, locked];
  for (const path of paths) f.launched(path, { taskId: "1" });
  f.launched(f.root, { taskId: "1" });
  const { findAll, remove } = await f.start();
  const [main, second, pulled, ...rows] = await findAll(
    ...[f.root, unread, merged, ...paths],
  );
  assert.deepEqual([second.title, second.taskIds], ["Task 2", ["4", "3", "2"]]);
  assert.equal(pulled.title, "Pull merged");
  assert.deepEqual(
    rows.map((w) => [w.group, w.reason, w.removable]),
    [
      ["active", undefined, false],
      ["kept", undefined, false],
      ["active", undefined, false],
      ["missing", undefined, true],
      ["missing", undefined, false],
    ],
  );
  for (const row of rows)
    assert.deepEqual([row.title, row.taskIds], ["Task 1", ["1"]], row.id);
  // Many tasks go through the main checkout, so it only has the name of an agent.
  assert.deepEqual([main.title, main.taskIds], ["Agent at-recent", []]);
  const refused = await remove(confirm(rows[2]));
  assert.match(refused.reason!, /^Another worktree is inside it\./);
});

test("Ducky keeps the worktree that the owner chose, until the owner changes that", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const files = f.add("files");
  f.write(files, "new");
  const first = await serve(t, f);
  const request = confirm(await first.find(path));
  for (const id of [path, path, files])
    assert.equal((await first.keep(id)).status, 200);
  const facts = ({ group, kept, removable }: Worktree) => [
    group,
    kept,
    removable,
  ];
  // Ducky starts again.
  const { keep, find, findAll, remove } = await serve(t, f);
  assert.deepEqual((await findAll(path, files, f.root)).map(facts), [
    ["safe", true, true],
    ["risk", true, false],
    ["kept", false, false],
  ]);
  const { state, reason } = await remove(request);
  assert.equal(state, "stayed");
  assert.equal(reason, "You chose to keep it. Ducky kept this worktree.");
  await kept(f, path);

  for (let i = 0; i < 2; i++)
    assert.equal((await keep(path, false)).status, 200);
  assert.deepEqual(facts(await find(path)), ["safe", false, true]);
  assert.equal((await remove(request)).state, "removed");
});

test("A choice to keep goes away with its worktree, and not before", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const { keep, find, list, remove } = await serve(t, f);
  assert.equal((await keep(path)).status, 200);
  const again = () => f.on.addWorktree(f.root, path, "topic");

  // Git cannot say what is there.
  const works = memory.fail("unreadable");
  assert.equal((await list()).errors.length, 1);
  works();
  assert.equal((await find(path)).kept, true);

  // Its folder can come back.
  rmSync(path, { recursive: true });
  const missing = await find(path);
  assert.deepEqual([missing.group, missing.kept], ["missing", true]);
  assert.equal((await remove(confirm(missing))).state, "removed");
  again();
  assert.equal((await find(path)).kept, false);

  // Removed outside Ducky.
  assert.equal((await keep(path)).status, 200);
  f.on.removeWorktree(f.root, path);
  await list();
  again();
  assert.equal((await find(path)).kept, false);
});

test("The owner can only keep a worktree that Git lists", async (t) => {
  const f = neighbours();
  const path = f.add("topic");
  const { post, keep, find } = await serve(t, f, [f.root, f.other], f.dbPath);
  for (const body of [{ id: path }, { id: path, kept: true, force: true }])
    assert.equal((await post("worktrees/keep", body)).status, 400);
  const elsewhere = join(f.tmp, "elsewhere");
  const unknown = await keep(elsewhere);
  assert.equal(unknown.status, 409);
  assert.match(unknown.body.error, /does not list.*Refresh the page/);
  // To stop is always possible.
  assert.equal((await keep(elsewhere, false)).status, 200);

  rmSync(join(f.other, ".git"), { recursive: true });
  const unsure = await keep(elsewhere);
  assert.equal(unsure.status, 502);
  assert.match(unsure.body.error, /could not list.*try again/);
  // Neither the other project nor the tools and GitHub matter for this one.
  f.paseo.down = f.orca.down = f.github.down = true;
  assert.equal((await keep(path)).status, 200);
  f.paseo.down = f.orca.down = f.github.down = false;
  assert.equal((await find(path)).kept, true);
});

// The first check waits until the test lets GitHub answer.
function slowGitHub(t: TestContext, f: Fixture) {
  const { readPublished } = sourcesOf(f.github.run);
  let answer = () => {};
  let reached = () => {};
  const waiting = new Promise<void>((resolve) => (answer = resolve));
  const started = new Promise<void>((resolve) => (reached = resolve));
  t.after(() => answer());
  let first = true;
  const more: Partial<Services> = {
    readPublished: async (...asked) => {
      if (first) {
        first = false;
        reached();
        await waiting;
      }
      return readPublished(...asked);
    },
  };
  return { answer, started, more };
}

test(
  "A check that began before a choice to keep shows it too",
  { timeout: 30_000 },
  async (t) => {
    const f = fixture(inMemory);
    const path = f.add("topic");
    const github = slowGitHub(t, f);
    const { keep, list } = await serve(t, f, undefined, undefined, github.more);
    const before = list();
    await github.started;
    assert.equal((await keep(path)).status, 200);
    const after = list();
    github.answer();
    for (const { worktrees } of await Promise.all([before, after]))
      assert.equal(worktrees.find((w) => w.id === path)?.kept, true);
  },
);

test(
  "A choice to keep during a check does not lose the sizes",
  { timeout: 30_000 },
  async (t) => {
    const f = fixture(inMemory);
    const path = f.add("topic");
    const risky = f.add("risky");
    f.write(risky, "new");
    const github = slowGitHub(t, f);
    const { keep, list, sizes } = await serve(
      t,
      f,
      undefined,
      undefined,
      github.more,
    );
    const before = list();
    await github.started;
    assert.equal((await keep(path)).status, 200);
    github.answer();
    await before;
    const measured = async (query?: string) => {
      let found: WorktreeSizes;
      do found = await sizes(query);
      while (found.measuring);
      return Object.keys(found.sizes).sort();
    };
    assert.deepEqual(await measured(), [path]);
    assert.deepEqual(await measured("?all"), [f.root, risky, path].sort());
  },
);
