import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { checkout } from "./fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { link, prepared } from "./prepared.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  isRemoving,
  worktreeCheck,
  worktreeGroup,
  worktreeList,
  worktreeRemoval,
  worktreeRun,
  worktreeSizes,
  type Worktree,
  type WorktreeRemoval,
  type WorktreeSizes,
} from "../shared/schema/worktrees.ts";
import { launchBranch } from "../shared/launch.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { createOrca } from "./orchestrators/orca.ts";
import { createPaseo } from "./orchestrators/paseo.ts";
import { realGit, type Git } from "./git.ts";
import { realAuthor, run } from "./real-git.fixture.ts";
import { memory, type Author } from "./repositories.fixture.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { createOutcomes, type Outcome } from "./sources/outcomes.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";
import { openKept } from "./storage/kept.ts";
import { openProgress } from "./storage/progress.ts";
import { openProjects } from "./storage/projects.ts";
import { withServices } from "../shared/services.ts";

process.env.PASEO_HOME = folder("paseo-home");
delete process.env.PASEO_HOST;

const old = new Date(Date.now() - 30 * 86_400_000);

// The dates of Git, also for the repositories in memory. Everything here happened a month
// ago, so nothing looks in use.
process.env.GIT_AUTHOR_DATE = old.toISOString();
process.env.GIT_COMMITTER_DATE = old.toISOString();

// Where a test has its repositories. Each refusal that protects work and each removal is
// also tested with the real Git. The rest is about lists, titles and results.
type On = Author & { git: Git };
const real: On = { ...realAuthor, git: realGit };
const inMemory: On = memory;

type FakePR = {
  number: number;
  title: string;
  url: string;
  state: string;
  headRefOid: string;
  isCrossRepository: boolean;
};

const pull = (headRefOid: string, extra: Partial<FakePR> = {}): FakePR => ({
  number: 7,
  title: "Topic",
  url: "https://github.com/example/app/pull/7",
  state: "OPEN",
  headRefOid,
  isCrossRepository: false,
  ...extra,
});

const write = (cwd: string, name: string, date = old) => {
  writeFileSync(join(cwd, name), name);
  utimesSync(join(cwd, name), date, date);
};

function build({ init, add, commit, setRef, setDefault }: On, tmp: string) {
  const root = join(tmp, "app");
  init(root, "git@github.com:example/app.git");
  write(root, "readme");
  write(root, ".gitignore");
  writeFileSync(join(root, ".gitignore"), "ignored\n");
  add(root);
  setRef(root, "refs/remotes/origin/main", commit(root, "Work 1"));
  setDefault(root, "main");
}
const newCheckout = prepared("cleanup", (tmp) => build(real, tmp));

function fixture(on = real) {
  const tmp = on === real ? newCheckout() : folder("cleanup");
  if (on !== real) build(on, tmp);
  const root = join(tmp, "app");
  const head = (cwd: string) => on.id(cwd);
  const base = head(root);
  // With the same date and message, two branches would share one commit.
  let number = 1;
  const commit = (cwd: string) => on.commit(cwd, "Work " + ++number);
  // A worktree on its own branch, with this many commits that are nowhere else.
  const add = (name: string, commits = 0, path = join(tmp, name)) => {
    on.addWorktree(root, path, { create: name });
    for (let i = 0; i < commits; i++) commit(path);
    return path;
  };

  const github = {
    down: false,
    heads: new Map<string, FakePR[]>(),
    branches: new Map([["main", base]]),
    prs: new Map<string, FakePR[]>(),
    async run(command: string, args: string[]) {
      assert.equal(command, "gh");
      if (github.down) throw Error("secret");
      const query = args.at(-1)!;
      const repository: Record<string, unknown> = {};
      for (const [, key, oid] of query.matchAll(
        /(h\d+): object\(oid: "(\w+)"/g,
      ))
        repository[key] = github.heads.has(oid)
          ? { associatedPullRequests: { nodes: github.heads.get(oid) } }
          : null;
      for (const [, key, name] of query.matchAll(
        /(b\d+): ref\(qualifiedName: "refs\/heads\/([^"]+)"/g,
      ))
        repository[key] = github.branches.has(name)
          ? { target: { oid: github.branches.get(name) } }
          : null;
      for (const [, key, name, oid] of query.matchAll(
        /(c\d+): ref\(qualifiedName: "refs\/heads\/([^"]+)"\) \{ compare\(headRef: "(\w+)"/g,
      )) {
        const tip = github.branches.get(name)!;
        const aheadBy = await on.git.countBeyond(root, oid, tip);
        repository[key] = { compare: { aheadBy } };
      }
      for (const [, key, name] of query.matchAll(
        /(p\d+): pullRequests\(headRefName: "([^"]+)"/g,
      ))
        repository[key] = { nodes: github.prs.get(name) ?? [] };
      return { data: { repository } };
    },
  };
  // What a fetch after a push leaves, and what GitHub then has.
  const push = (name: string) => {
    const tip = on.id(root, name);
    on.setRef(root, "refs/remotes/origin/" + name, tip);
    github.branches.set(name, tip);
  };

  const remove = (path: string) => on.git.removeWorktree(root, path);
  const paseo = {
    down: false,
    // Answers success and leaves the folder.
    ignores: false,
    agents: [] as object[],
    workspaces: [
      { workspaceId: "base", name: "Base", project: "App", cwd: root },
    ],
    own: [] as string[],
    writes: [] as string[][],
    projects: [{ projectId: "app", name: "App", kind: "git", path: root }],
    async run(args: string[]) {
      if (paseo.down) throw Error("secret");
      if (args[0] === "project") return paseo.projects;
      if (args[0] === "workspace") return paseo.workspaces;
      if (args[0] === "daemon") throw Error();
      if (args[0] === "ls") return paseo.agents;
      if (args[1] === "ls")
        return paseo.own.map((cwd) => ({ name: "Tree", cwd, agent: null }));
      paseo.writes.push(args);
      if (!paseo.ignores) await remove(args[2]);
      return { status: "archived" };
    },
  };
  const orca = {
    down: false,
    own: [] as string[],
    writes: [] as string[][],
    async run(args: string[]) {
      if (orca.down) throw Error("secret");
      if (args[0] === "agent") return { truncated: false, agents: [] };
      const row = (path: string, isMainWorktree: boolean) => ({
        hostId: "local",
        workspaceKind: "git",
        repoId: "repo-1",
        repo: "app",
        path,
        isMainWorktree,
      });
      if (args[1] === "ps")
        return {
          truncated: false,
          worktrees: [
            row(root, true),
            ...orca.own.map((path) => row(path, false)),
          ],
        };
      orca.writes.push(args);
      await remove(args[3].slice("path:".length));
      return {};
    },
  };
  const agent = (id: string, cwd: string, extra: object = {}) => ({
    id,
    name: "Agent " + id,
    provider: "codex",
    status: "idle",
    workspaceId: "base",
    updatedAt: old.toISOString(),
    cwd,
    ...extra,
  });
  return {
    on,
    tmp,
    root,
    base,
    git: run,
    head,
    commit,
    write,
    add,
    push,
    github,
    paseo,
    orca,
    agent,
  };
}

type Fixture = ReturnType<typeof fixture>;

async function until<T>(
  read: () => T | Promise<T>,
  done: (value: T) => boolean = Boolean,
) {
  const end = Date.now() + 20_000;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    assert.ok(Date.now() < end, "it took too long");
    await setTimeout(5);
  }
}

async function serve(
  t: TestContext,
  f: Fixture,
  enabled = [f.root],
  dbPath = join(f.tmp, "db.sqlite"),
  more: Partial<Services> = {},
) {
  const none = { tasks: [], prs: [], issues: [], errors: {} };
  // The check that follows a removal does not go on after the test.
  let isOver = false;
  const git = Object.fromEntries(
    Object.entries(f.on.git).map(([name, ask]) => [
      name,
      (...args: unknown[]) => {
        if (isOver) throw Error("The test is over");
        return (ask as (...args: unknown[]) => unknown)(...args);
      },
    ]),
  ) as unknown as Git;
  const server = createDucky({
    ...fakeServices,
    git,
    // A test can replace them later.
    orchestrators: [
      createOrca((args) => f.orca.run(args)),
      createPaseo((args) => f.paseo.run(args)),
    ],
    readOpenPR: async () => undefined,
    readTaskDetail: async (id) => ({ id, title: "Task", url: "" }),
    readTaskPRs: async () => ({ prs: [], partial: false }),
    checkIssues: async () => {},
    getAsanaProject: async (id, asanaKind) => ({ id, name: "In", asanaKind }),
    searchAsanaProjects: async () => [],
    readProjectSources: async () => none,
    readSources: async () => none,
    readPublished: sourcesOf((command, args) => f.github.run(command, args))
      .readPublished,
    readTrace: async () => "",
    dbPath,
    ...more,
  }).local.listen(0, "127.0.0.1");
  t.after(() => {
    isOver = true;
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const { csrf } = await (await fetch(origin + "/api/snapshot")).json();
  const post = async (route: string, body: unknown) => {
    const response = await fetch(origin + "/api/" + route, {
      method: "POST",
      headers: {
        origin,
        "content-type": "application/json",
        "x-ducky-token": csrf,
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  const store = openProjects(dbPath);
  enabled.forEach(store.enable);
  store.close();
  const list = async () => {
    const response = await fetch(origin + "/api/worktrees");
    assert.equal(response.status, 200);
    return worktreeList.parse(await response.json());
  };
  // One list, because each one examines every worktree.
  const findAll = async (...ids: string[]) => {
    // It must not share the check that follows a removal.
    await until(known, ({ checking }) => !checking);
    const { worktrees } = await list();
    return ids.map((id) => {
      const row = worktrees.find((w) => w.id === id);
      assert.ok(row, "listed");
      return row;
    });
  };
  const find = async (id: string) => (await findAll(id))[0];
  // The answer about one linked project.
  const listOf = async (projectId: string) => {
    const response = await fetch(
      `${origin}/api/projects/${projectId}/worktrees`,
    );
    const body = await response.json();
    return {
      status: response.status,
      error: body.error as string | undefined,
      worktrees: response.ok ? worktreeList.parse(body).worktrees : [],
    };
  };
  const sizes = async (query = "") => {
    const response = await fetch(origin + "/api/worktrees/sizes" + query);
    return worktreeSizes.parse(await response.json());
  };
  const get = async (route: string) =>
    (await fetch(origin + "/api/worktrees/" + route)).json();
  const known = async () => worktreeCheck.parse(await get("check"));
  const run = async () => worktreeRun.nullable().parse(await get("run"));
  // Removes these worktrees in one run and waits for the results, but not for the check
  // that follows.
  const removeAll = async (requests: WorktreeRemoval[], projectId?: string) => {
    const answer = await post("worktrees/remove", {
      place: { projectId },
      worktrees: requests,
    });
    assert.equal(answer.status, 200);
    const done = await until(run, (value) => !isRemoving(value));
    return done!.results;
  };
  const remove = async (request: WorktreeRemoval, projectId?: string) =>
    (await removeAll([request], projectId))[0];
  const keep = (id: string, kept = true) =>
    post("worktrees/keep", { id, kept });
  const close = () => new Promise((resolve) => server.close(resolve));
  return {
    ...{ origin, post, list, listOf, find, findAll, sizes, remove, removeAll },
    ...{ keep, known, run, close },
  };
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

// A worktree with nothing to lose, whose last commit was made this many hours ago.
function used(f: Fixture, name: string, hours: number) {
  const path = join(f.tmp, name);
  f.on.addWorktree(f.root, path, { create: name });
  f.on.commit(path, "Late", Math.floor(hoursAgo(hours).getTime() / 1000));
  f.push(name);
  return path;
}

// An agent that does nothing now, and did something there this many hours ago.
const visit = (f: Fixture, path: string, hours: number) =>
  f.paseo.agents.push(
    f.agent("visitor", path, { updatedAt: hoursAgo(hours).toISOString() }),
  );

const confirm = (row: Worktree) => worktreeRemoval.strip().parse(row);

const kept = async (f: Fixture, path: string) => {
  assert.ok(existsSync(path));
  assert.ok((await f.on.git.worktrees(f.root)).has(path));
  assert.deepEqual([...f.paseo.writes, ...f.orca.writes], []);
};

test("Each worktree is in the group that tells what would be lost", async (t) => {
  const f = fixture();
  const files = f.add("files");
  f.write(files, "new one");
  f.write(files, " spaced ");
  mkdirSync(join(files, "folder"));
  f.write(files, "folder/a");
  f.write(files, "folder/b");
  f.write(files, "ignored");
  rmSync(join(files, "readme"));
  const commits = f.add("commits", 3);
  const partly = f.add("partly", 1);
  f.push("partly");
  f.commit(partly);
  f.commit(partly);
  const waiting = f.add("waiting", 1);
  f.push("waiting");
  f.github.prs.set("waiting", [pull(f.head(waiting))]);
  const pushed = f.add("pushed", 1);
  f.push("pushed");
  f.write(pushed, "ignored");
  const merged = f.add("merged");
  const gone = f.add("gone", 1);
  rmSync(gone, { recursive: true });
  const recent = f.add("recent");
  f.write(recent, "now", new Date());
  const busy = f.add("busy");
  f.paseo.agents.push(f.agent("one", busy, { status: "running" }));
  const talked = f.add("talked");
  f.paseo.agents.push(
    f.agent("two", talked, { updatedAt: new Date().toISOString() }),
  );
  const { list } = await serve(t, f);
  const { worktrees, errors } = await list();
  assert.deepEqual(errors, []);
  const rows = new Map(worktrees.map((w) => [w.id, w]));
  const facts = (path: string) => {
    const { group, removable, files, commits } = rows.get(path)!;
    return [group, removable, files, commits];
  };
  assert.deepEqual(facts(files), ["risk", false, 5, 0]);
  assert.deepEqual(facts(commits), ["risk", false, 0, 3]);
  assert.deepEqual(facts(partly), ["risk", false, 0, 2]);
  assert.deepEqual(facts(waiting), ["waiting", false, 0, 0]);
  assert.equal(rows.get(waiting)?.pr?.number, 7);
  assert.deepEqual(facts(pushed), ["safe", true, 0, 0]);
  assert.deepEqual(facts(merged), ["safe", true, 0, 0]);
  assert.deepEqual(facts(gone), ["missing", true, undefined, 1]);
  assert.deepEqual(facts(recent), ["active", false, 1, 0]);
  assert.deepEqual(facts(busy), ["active", false, 0, 0]);
  assert.deepEqual(
    rows.get(busy)?.agents.map((a) => a.id),
    ["one"],
  );
  assert.deepEqual(facts(talked), ["active", false, 0, 0]);
  assert.deepEqual(facts(f.root), ["active", false, 0, 0]);
  assert.equal(worktrees.length, 11);
});

test("Only a merged pull request at the same commit proves the work is on GitHub", async (t) => {
  const f = fixture();
  const path = f.add("topic", 2);
  const head = f.head(path);
  f.github.heads.set(head, [pull(head, { state: "MERGED" })]);
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");

  f.commit(path);
  const next = f.head(path);
  f.github.heads.set(next, [pull(head, { state: "MERGED" })]);
  const row = await find(path);
  assert.deepEqual([row.group, row.commits], ["risk", 3]);

  f.github.heads.set(next, [pull(next, { state: "CLOSED" })]);
  assert.equal((await find(path)).group, "risk");
});

test("The last fetch is no proof when GitHub does not have the branch any more", async (t) => {
  const f = fixture();
  const path = f.add("topic", 2);
  f.push("topic");
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");
  f.github.branches.delete("topic");
  const row = await find(path);
  assert.deepEqual([row.group, row.commits], ["risk", 2]);
});

test("A branch that moved on GitHub is proof only while it contains the commit", async (t) => {
  const f = fixture();
  const path = f.add("topic", 1);
  const other = f.add("other", 1);
  f.push("topic");
  const head = f.head(path);
  f.github.heads.set(head, []);
  const { find, remove } = await serve(t, f);
  const row = await find(path);
  assert.equal(row.group, "safe");
  // Someone added a commit.
  const next = f.git(path, "commit-tree", "HEAD^{tree}", "-p", head, "-m", "+");
  f.github.branches.set("topic", next);
  assert.equal((await find(path)).group, "safe");
  // Someone forced another history.
  f.github.branches.set("topic", f.head(other));
  const forced = await find(path);
  assert.deepEqual([forced.group, forced.commits], ["risk", 1]);
  assert.equal((await remove(confirm(row))).state, "stayed");
  await kept(f, path);
});

test("A pull request from a fork counts only at the same commit", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const head = f.head(path);
  f.github.prs.set("topic", [
    pull("a".repeat(40), { isCrossRepository: true }),
  ]);
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");
  f.github.prs.set("topic", [pull(head, { isCrossRepository: true })]);
  assert.equal((await find(path)).group, "waiting");
});

test("A pull request of the branch that a local one follows counts, also with another name", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  f.github.prs.set("renamed", [pull("a".repeat(40))]);
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");
  // As in a clone. Without it, Git does not know what a branch follows.
  const refs = "+refs/heads/*:refs/remotes/origin/*";
  f.git(path, "config", "remote.origin.fetch", refs);
  f.git(path, "config", "branch.topic.remote", "origin");
  f.git(path, "config", "branch.topic.merge", "refs/heads/renamed");
  const row = await find(path);
  assert.deepEqual([row.group, row.removable], ["waiting", false]);
  assert.equal(row.pr?.number, 7);
});

const doubts: [string, RegExp, (f: Fixture, path: string) => unknown][] = [
  [
    "GitHub is down",
    /^GitHub answered with an error/,
    (f) => (f.github.down = true),
  ],
  ["Paseo is down", /check Paseo/, (f) => (f.paseo.down = true)],
  ["Orca is down", /check Orca/, (f) => (f.orca.down = true)],
  [
    "it is locked",
    /git worktree unlock/,
    (f, path) => f.git(f.root, "worktree", "lock", path),
  ],
  [
    "the project has no GitHub origin",
    /no GitHub origin/,
    (f) =>
      f.git(f.root, "config", "remote.origin.url", "https://example.com/app"),
  ],
  [
    "its .git file is gone",
    /\.git file is gone/,
    (_, path) => rmSync(join(path, ".git")),
  ],
  ...["--skip-worktree", "--assume-unchanged"].map(
    (mark): (typeof doubts)[number] => [
      "a changed file is marked " + mark,
      /ignores changes/,
      (f, path) => {
        f.git(path, "update-index", mark, "readme");
        writeFileSync(join(path, "readme"), "changed");
      },
    ],
  ),
  [
    "a rebase is not finished",
    /rebase/,
    (f, path) =>
      mkdirSync(join(f.git(path, "rev-parse", "--git-dir"), "rebase-merge")),
  ],
  [
    "a merge is not finished",
    /merge is not finished/,
    (f, path) =>
      writeFileSync(
        join(f.git(path, "rev-parse", "--git-dir"), "MERGE_HEAD"),
        f.head(path) + "\n",
      ),
  ],
  [
    "a folder cannot be read",
    /could not read everything/,
    (f, path) => {
      mkdirSync(join(path, "closed"));
      f.write(path, "closed/work");
      chmodSync(join(path, "closed"), 0o300);
    },
  ],
  [
    "another repository is inside it",
    /repository is inside it/,
    (f, path) => {
      const inner = join(path, "inner");
      mkdirSync(inner);
      f.git(inner, "init", "-q", "-b", "main");
      f.commit(inner);
      f.git(path, "-c", "advice.addEmbeddedRepo=false", "add", "inner");
      f.commit(path);
      f.push("topic");
    },
  ],
  [
    "a clone replaced its folder",
    /Another repository is in its folder/,
    (f, path) => {
      rmSync(path, { recursive: true });
      f.git(f.tmp, "clone", "-q", f.root, path);
    },
  ],
  [
    "its disk is not connected",
    /disk/,
    (f, path) =>
      writeFileSync(
        join(f.git(path, "rev-parse", "--git-dir"), "gitdir"),
        "/Volumes/ducky-test-absent/topic/.git\n",
      ),
  ],
];
test("A worktree without any of these doubts is safe", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");
});

for (const [name, note, prepare] of doubts)
  test(`A worktree is unknown and stays when ${name}`, async (t) => {
    // Orca shows it with the real Git, and so does a removal while Paseo stops.
    const f = fixture(name === "Paseo is down" ? inMemory : real);
    const path = f.add("topic");
    const { list, remove } = await serve(t, f);
    prepare(f, path);
    const row = (await list()).worktrees.find((w) => w.branch === "topic");
    assert.ok(row);
    assert.deepEqual([row.group, row.removable], ["unknown", false]);
    assert.match(row.note ?? "", note);
    // What is wrong, then what the owner can do.
    assert.match(row.note ?? "", /\. .+\.$/);
    assert.doesNotMatch(JSON.stringify(row), /secret/);
    const { state, reason } = await remove(confirm(row));
    assert.equal(state, "stayed");
    assert.match(reason ?? "", note);
    assert.ok(existsSync(path));
    assert.deepEqual([...f.paseo.writes, ...f.orca.writes], []);
  });

test("A broken worktree inside the main checkout is not read as the main checkout", async (t) => {
  const f = fixture();
  const path = f.add("topic", 0, join(f.root, "ignored"));
  f.write(path, "new");
  rmSync(join(path, ".git"));
  // Git would answer there for the repository around it.
  const { find, remove } = await serve(t, f);
  const row = await find(path);
  assert.deepEqual([row.group, row.files], ["unknown", undefined]);
  assert.equal((await remove(confirm(row))).state, "stayed");
  assert.ok(existsSync(join(path, "new")));
});

test("Without GitHub, the last fetch does not say how many commits are missing", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic", 2);
  const { find } = await serve(t, f);
  assert.equal((await find(path)).commits, 2);
  f.github.down = true;
  const row = await find(path);
  assert.deepEqual([row.group, row.commits], ["unknown", undefined]);
});

test("A project whose worktrees cannot be listed is an error, not an empty list", async (t) => {
  const f = fixture();
  const { list } = await serve(t, f);
  f.paseo.down = f.orca.down = true;
  assert.deepEqual(await list(), {
    worktrees: [],
    errors: [
      {
        project: "app",
        reason:
          "Ducky could not check Paseo and Orca. Paseo answered with an error. Check the local Paseo daemon and CLI. Orca answered with an error. Check the local Orca app and CLI.",
      },
    ],
  });
  f.paseo.down = f.orca.down = false;
  rmSync(join(f.root, ".git"), { recursive: true });
  const { worktrees, errors } = await list();
  assert.deepEqual([worktrees.length, errors.length], [0, 1]);
});

test("Ducky never removes a checkout that something else needs", async (t) => {
  const f = fixture();
  const linked = f.add("linked");
  const outer = f.add("outer");
  const inner = f.add("inner", 0, join(outer, "ignored"));
  f.paseo.workspaces.push({
    workspaceId: "linked",
    name: "Linked",
    project: "App",
    cwd: linked,
  });
  const { post, find, findAll, remove, removeAll } = await serve(t, f);
  const bound = await post("projects", {
    sourceId: f.root,
    workspaceId: linked,
    tasks: { tracker: "asana", kind: "project", id: "7" },
  });
  assert.equal(bound.status, 200);
  const notes = [/main checkout/, /project in Ducky/, /inside it/];
  const [free, ...rows] = await findAll(inner, f.root, linked, outer);
  assert.equal(free.group, "safe");
  const results = await removeAll(rows.map(confirm));
  for (const [i, row] of rows.entries()) {
    const path = row.id;
    assert.deepEqual([row.group, row.removable], ["kept", false], path);
    const { state, reason } = results[i];
    assert.equal(state, "stayed");
    assert.match(reason ?? "", notes[i]);
    await kept(f, path);
  }

  rmSync(linked, { recursive: true });
  const row = await find(linked);
  assert.deepEqual([row.group, row.removable], ["missing", false]);
  assert.match(row.note ?? "", /project in Ducky.*Restore its folder/);
  assert.equal((await remove(confirm(row))).state, "stayed");
});

test("An agent in a tool that no project uses keeps its worktree", async (t) => {
  const f = fixture(inMemory);
  const topic = f.add("topic");
  const { post, find, removeAll } = await serve(t, f);
  const bound = await post("projects", {
    ...{ sourceId: f.root, workspaceId: f.root, orchestrators: ["orca"] },
    tasks: { tracker: "github" },
  });
  assert.equal(bound.status, 200);
  const free = await find(topic);
  assert.equal(free.group, "safe");
  // The owner starts it in Paseo, not from Ducky.
  f.paseo.agents.push(f.agent("one", topic, { status: "running" }));
  const [{ state }] = await removeAll([confirm(free)]);
  assert.equal(state, "stayed");
  await kept(f, topic);
  assert.equal((await find(topic)).group, "active");
});

test("Ducky keeps the checkout that it follows", async (t) => {
  const f = fixture();
  const path = join(f.tmp, "topic");
  // The followed checkout is a constant, so it becomes a worktree here.
  f.git(f.root, "worktree", "add", "-q", "-b", "topic", path);
  const link = readFileSync(join(path, ".git"), "utf8");
  const dir = f.git(path, "rev-parse", "--git-dir");
  const saved = join(f.tmp, "saved");
  execFileSync("mv", [join(checkout, ".git"), saved]);
  t.after(() => {
    rmSync(join(checkout, ".git"));
    execFileSync("mv", [saved, join(checkout, ".git")]);
    for (const name of ["readme", ".gitignore"]) rmSync(join(checkout, name));
  });
  writeFileSync(join(checkout, ".git"), link);
  writeFileSync(join(dir, "gitdir"), join(checkout, ".git") + "\n");
  for (const name of ["readme", ".gitignore"])
    execFileSync("cp", ["-p", join(path, name), join(checkout, name)]);
  const { find } = await serve(t, f);
  const row = await find(checkout);
  assert.deepEqual([row.group, row.removable], ["kept", false]);
  assert.match(row.note ?? "", /follows/);
});

function addSubmodule(f: Fixture, tagged = false) {
  const library = join(f.tmp, "library");
  mkdirSync(library);
  f.git(library, "init", "-q", "-b", "main");
  f.commit(library);
  if (tagged) {
    // A release that is on no branch of the library any more.
    f.git(library, "checkout", "-q", "--detach");
    f.commit(library);
    f.git(library, "tag", "v1");
    f.git(library, "checkout", "-q", "main");
  }
  const path = f.add("topic");
  f.git(
    path,
    ...["-c", "protocol.file.allow=always"],
    ...["submodule", "--quiet", "add", library, "library"],
  );
  f.commit(path);
  f.push("topic");
  return path;
}

test("Submodules keep a worktree, unless Paseo removes it", async (t) => {
  const f = fixture();
  const path = addSubmodule(f);
  const { find } = await serve(t, f);
  const row = await find(path);
  assert.equal(row.group, "kept");
  assert.match(row.note ?? "", /submodules/);
  f.paseo.own.push(path);
  assert.equal((await find(path)).group, "safe");

  // A commit on a branch of the submodule that is not checked out.
  const module = join(path, "library");
  f.git(module, "checkout", "-q", "-b", "side");
  f.commit(module);
  f.git(module, "checkout", "-q", "main");
  const { group, files, commits } = await find(path);
  assert.deepEqual([group, files, commits], ["risk", 0, 1]);
});

test("A submodule at a release that only a tag has is not at risk", async (t) => {
  const f = fixture();
  const path = addSubmodule(f, true);
  f.git(join(path, "library"), "checkout", "-q", "v1");
  f.git(path, "add", "library");
  f.commit(path);
  f.push("topic");
  f.paseo.own.push(path);
  const { find, remove } = await serve(t, f);
  const row = await find(path);
  assert.deepEqual([row.group, row.commits], ["safe", 0]);
  // Git forgets the entry of a missing folder, even with submodules.
  rmSync(path, { recursive: true });
  const missing = await find(path);
  assert.deepEqual([missing.group, missing.removable], ["missing", true]);
  assert.equal((await remove(confirm(missing))).state, "removed");
});

const inSubmodule: [string, (f: Fixture, path: string) => unknown][] = [
  [
    "on the branch that is checked out",
    (f, path) => {
      f.commit(join(path, "library"));
      f.git(path, "add", "library");
      f.commit(path);
      f.push("topic");
    },
  ],
  [
    "under a tag",
    (f, path) => {
      const module = join(path, "library");
      f.git(module, "checkout", "-q", "--detach");
      f.commit(module);
      f.git(module, "tag", "v1");
      f.git(module, "checkout", "-q", "main");
    },
  ],
  [
    "in a submodule that is not checked out any more",
    (f, path) => {
      const module = join(path, "library");
      f.git(module, "checkout", "-q", "-b", "side");
      f.commit(module);
      f.git(module, "checkout", "-q", "main");
      f.git(path, "submodule", "deinit", "-f", "library");
    },
  ],
];
for (const [name, prepare] of inSubmodule)
  test(`Paseo does not remove a commit ${name}`, async (t) => {
    const f = fixture();
    const path = addSubmodule(f);
    f.paseo.own.push(path);
    const { find, remove } = await serve(t, f);
    prepare(f, path);
    const row = await find(path);
    assert.deepEqual([row.group, row.files, row.commits], ["risk", 0, 1]);
    assert.match(row.note ?? "", /submodule/);
    assert.equal((await remove(confirm(row))).state, "stayed");
    await kept(f, path);
  });

test("Commits that are only in the history of the worktree are at risk", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  const amended = f.add("amended", 1);
  f.git(amended, "commit", "-q", "--amend", "--allow-empty", "-m", "Again");
  f.push("amended");
  const { find, remove } = await serve(t, f);
  // The history of the branch keeps the first version.
  assert.equal((await find(amended)).group, "safe");
  f.git(path, "checkout", "-q", "--detach");
  f.commit(path);
  f.commit(path);
  f.git(path, "checkout", "-q", "topic");
  const row = await find(path);
  assert.deepEqual([row.group, row.files, row.commits], ["risk", 0, 2]);
  assert.match(row.note ?? "", /git reflog/);
  assert.equal((await remove(confirm(row))).state, "stayed");
  await kept(f, path);

  // A push cannot save them, so a recent worktree says it too.
  const updatedAt = new Date().toISOString();
  f.paseo.agents.push(f.agent("late", path, { updatedAt }));
  const recent = await find(path);
  assert.deepEqual([recent.group, recent.commits], ["active", 2]);
  assert.match(recent.note ?? "", /last seven days\..*git reflog/);
  f.paseo.agents.pop();

  rmSync(path, { recursive: true });
  const missing = await find(path);
  assert.deepEqual([missing.group, missing.removable], ["missing", false]);
  assert.match(missing.note ?? "", /only in its history.*restore its folder/);
  assert.equal((await remove(confirm(missing))).state, "stayed");
});

test("A missing folder keeps its entry while Git holds other work for it", async (t) => {
  const f = fixture();
  const staged = f.add("staged");
  f.write(staged, "new");
  f.git(staged, "add", "new");
  const merging = f.add("merging");
  const dir = f.git(merging, "rev-parse", "--git-dir");
  writeFileSync(join(dir, "MERGE_AUTOSTASH"), f.head(merging) + "\n");
  const clean = f.add("clean");
  for (const path of [staged, merging, clean])
    rmSync(path, { recursive: true });
  const { findAll, remove, removeAll } = await serve(t, f);
  const [free, ...rows] = await findAll(clean, staged, merging);
  const results = await removeAll(rows.map(confirm));
  for (const [i, row] of rows.entries()) {
    const path = row.id;
    const note = [/staged changes/, /merge is not finished/][i];
    assert.deepEqual([row.group, row.removable], ["missing", false]);
    assert.match(row.note ?? "", note);
    assert.equal(results[i].state, "stayed");
    assert.ok(f.git(f.root, "worktree", "list").includes(path));
  }
  // Its branch stays, so GitHub has nothing to confirm.
  f.github.down = true;
  assert.equal((await remove(confirm(free))).state, "removed");
});

test("Without a branch, GitHub confirms its default branch", async (t) => {
  const f = fixture();
  const path = join(f.tmp, "detached");
  f.git(f.root, "worktree", "add", "-q", "--detach", path);
  const { find, remove } = await serve(t, f);
  const row = await find(path);
  assert.equal(row.group, "safe");
  const head = f.git(f.root, "commit-tree", "HEAD^{tree}", "-m", "Rewritten");
  f.github.branches.set("main", head);
  f.github.heads.set(row.head, []);
  assert.equal((await find(path)).group, "risk");
  assert.equal((await remove(confirm(row))).state, "stayed");
  await kept(f, path);
});

test("A worktree of another project keeps the one around it", async (t) => {
  const f = fixture();
  const other = join(f.tmp, "other");
  mkdirSync(other);
  f.git(other, "init", "-q", "-b", "main");
  f.commit(other);
  const outer = f.add("outer");
  const inner = join(outer, "ignored", "inner");
  f.git(other, "worktree", "add", "-q", "-b", "inner", inner);
  f.write(inner, "new");
  f.paseo.projects.push({
    projectId: "other",
    name: "Other",
    kind: "git",
    path: other,
  });
  f.paseo.workspaces.push({
    workspaceId: "other",
    name: "Other",
    project: "Other",
    cwd: other,
  });
  // Only the first project is enabled.
  const { find, remove } = await serve(t, f);
  const row = await find(outer);
  assert.equal(row.group, "kept");
  assert.match(row.note ?? "", /inside it/);

  const config = join(other, ".git", "config");
  const saved = readFileSync(config, "utf8");
  writeFileSync(config, saved + "[broken\n");
  const unlisted = await find(outer);
  assert.equal(unlisted.group, "unknown");
  assert.match(unlisted.note ?? "", /could not list/);
  assert.equal((await remove(confirm(row))).state, "stayed");
  assert.ok(existsSync(join(inner, "new")));
  await kept(f, outer);
});

test("A missing folder is cleaned only when its commits stay somewhere", async (t) => {
  const f = fixture();
  const branch = f.add("topic", 1);
  const lost = join(f.tmp, "lost");
  f.git(f.root, "worktree", "add", "-q", "--detach", lost);
  f.commit(lost);
  const head = f.head(lost);
  const locked = f.add("locked");
  f.git(f.root, "worktree", "lock", locked);
  for (const path of [branch, lost, locked]) rmSync(path, { recursive: true });
  // Git removes this entry, whoever made the folder.
  f.paseo.own.push(branch);
  const { find, findAll, remove, removeAll } = await serve(t, f);

  const [row, ...others] = await findAll(branch, lost, locked);
  assert.deepEqual([row.group, row.removable], ["missing", true]);
  assert.deepEqual(await remove(confirm(row)), {
    worktree: confirm(row),
    state: "removed",
  });
  assert.deepEqual(f.paseo.writes, []);
  assert.equal(f.git(f.root, "rev-parse", "topic"), row.head);

  for (const row of others)
    assert.deepEqual([row.group, row.removable], ["missing", false]);
  for (const { state } of await removeAll(others.map(confirm)))
    assert.equal(state, "stayed");
  assert.equal(
    f.git(f.root, "worktree", "list", "--porcelain").match(/^worktree /gm)
      ?.length,
    3,
  );

  f.github.heads.set(head, [pull(head, { state: "MERGED" })]);
  assert.equal((await remove(confirm(await find(lost)))).state, "removed");
});

const changes: [string, RegExp, (f: Fixture, path: string) => unknown][] = [
  ["a new file", /not committed/, (f, path) => f.write(path, "new")],
  ["a new commit", /commit changed/, (f, path) => f.commit(path)],
  [
    "a new agent",
    /agent is working/,
    (f, path) =>
      f.paseo.agents.push(f.agent("one", path, { status: "running" })),
  ],
  [
    "an agent that worked there",
    /used in the last 7 days/,
    (f, path) => {
      const updatedAt = new Date().toISOString();
      f.paseo.agents.push(f.agent("one", path, { updatedAt }));
    },
  ],
  [
    "a missing folder",
    /folder is gone/,
    (_, path) => rmSync(path, { recursive: true }),
  ],
];
for (const [name, expected, change] of changes)
  test(`A removal stops after ${name}`, async (t) => {
    // The next tests have the same with the real Git, at a later moment.
    const isNext = during.some(([other]) => other === name);
    const f = fixture(isNext ? inMemory : real);
    const path = f.add("topic");
    f.paseo.own.push(path);
    const { find, remove } = await serve(t, f);
    const row = await find(path);
    assert.equal(row.removable, true);
    change(f, path);
    const { state, reason } = await remove(confirm(row));
    assert.equal(state, "stayed");
    assert.match(reason ?? "", expected);
    assert.ok((await f.on.git.worktrees(f.root)).has(path));
    assert.deepEqual(f.paseo.writes, []);
  });

// The owner keeps it from another device.
function mark(f: Fixture, id: string) {
  const store = openKept(join(f.tmp, "db.sqlite"));
  store.keep({ id, root: f.root });
  store.close();
}

const during: [string, RegExp, (f: Fixture, path: string) => unknown][] = [
  ["a new commit", /commit changed/, (f, path) => f.commit(path)],
  [
    "a new agent",
    /agent is working/,
    (f, path) =>
      f.paseo.agents.push(f.agent("one", path, { status: "running" })),
  ],
  ["a tool that stopped", /check Paseo/, (f) => (f.paseo.down = true)],
  ["a choice to keep it", /chose to keep it/, (f, path) => mark(f, path)],
];
const duringRecent: typeof during = [
  ...during,
  [
    "an agent that came and went",
    /used in the last hour/,
    (f, path) => visit(f, path, 0),
  ],
];
for (const [group, name, expected, change] of [
  ...during.map((row) => ["safe", ...row] as const),
  ...duringRecent.map((row) => ["recent", ...row] as const),
])
  test(`A removal of a ${group} worktree stops after ${name} while GitHub answers`, async (t) => {
    const f = fixture();
    const path = used(f, "topic", group === "safe" ? 24 * 30 : 2);
    const { find, remove } = await serve(t, f);
    const row = await find(path);
    assert.equal(row.group, group);
    const has = f.github.branches.has.bind(f.github.branches);
    let done = false;
    f.github.branches.has = (branch) => {
      if (!done) change(f, path);
      done = true;
      return has(branch);
    };
    const { state, reason } = await remove(confirm(row));
    assert.ok(done);
    assert.equal(state, "stayed");
    assert.match(reason ?? "", expected);
    await kept(f, path);
  });

test("A request to send work keeps the worktree until its agent answers", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  f.paseo.own.push(path);
  f.paseo.workspaces.push({
    workspaceId: "topic",
    name: "Topic",
    project: "App",
    cwd: path,
  });
  f.paseo.agents.push(f.agent("one", path, { workspaceId: "topic" }));
  const dbPath = join(f.tmp, "ducky.sqlite");
  const { find, remove } = await serve(t, f, [f.root], dbPath);
  const row = await find(path);
  assert.equal(row.group, "safe");
  openProjects(dbPath).reservePublication(
    {
      requestId: "00000000-0000-4000-8000-000000000001",
      agentId: "one",
      sourceId: f.root,
      status: "uncertain",
      createdAt: old.toISOString(),
      previousUpdate: old.toISOString(),
    },
    "digest",
  );
  assert.equal((await find(path)).group, "active");
  assert.equal((await remove(confirm(row))).state, "stayed");
  await kept(f, path);
});

test("A folder that came back is not forgotten", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  const { find, remove } = await serve(t, f);
  execFileSync("mv", [path, path + "-away"]);
  const row = await find(path);
  assert.equal(row.group, "missing");
  execFileSync("mv", [path + "-away", path]);
  const { state, reason } = await remove(confirm(row));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /folder is back/);
  await kept(f, path);
});

test("Each tool removes its own worktrees without force, and the branches stay", async (t) => {
  const f = fixture();
  const names = ["paseo", "orca", "git"];
  const [paseo, orca, plain] = names.map((name) => f.add(name, 1));
  names.forEach(f.push);
  f.paseo.own.push(paseo);
  // Orca lists every worktree of the repository.
  f.orca.own.push(paseo, orca);
  const { list, remove, removeAll } = await serve(t, f);
  // Records every Git command of the server, then runs it.
  const bin = folder("git");
  const commandLog = join(bin, "log");
  const { PATH } = process.env;
  const gitPath = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
  writeFileSync(
    join(bin, "git"),
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${commandLog}'\nexec '${gitPath}' "$@"\n`,
    { mode: 0o755 },
  );
  t.after(() => (process.env.PATH = PATH));
  process.env.PATH = bin + ":" + PATH;
  const rows = (await list()).worktrees.filter((w) => w.id !== f.root);
  assert.deepEqual(
    new Map(rows.map((w) => [w.id, w.manager])),
    new Map([
      [paseo, "paseo"],
      [orca, "orca"],
      [plain, undefined],
    ]),
  );
  for (const { state } of await removeAll(rows.map(confirm)))
    assert.equal(state, "removed");
  for (const path of [paseo, orca, plain]) assert.ok(!existsSync(path));
  assert.deepEqual(
    names.map((name) => f.git(f.root, "rev-parse", name)).sort(),
    rows.map((w) => w.head).sort(),
  );
  assert.deepEqual(f.paseo.writes, [["worktree", "archive", paseo, "--json"]]);
  assert.deepEqual(f.orca.writes, [
    ["worktree", "rm", "--worktree", "path:" + orca],
  ]);
  const commands = readFileSync(commandLog, "utf8").split("\n");
  assert.deepEqual(
    commands.filter((c) => c.includes("worktree remove")),
    // Without a tool, Ducky asks Git. The others are what the tools do here.
    [plain, orca, paseo].map((path) => "worktree remove " + path),
  );
  for (const command of commands)
    assert.doesNotMatch(command, /(^| )(--force|-f|--delete-branch|-D)( |$)/);
  const { state, reason } = await remove(confirm(rows[0]));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /does not list/);
});

test("A tool that leaves the folder is not believed, and the next removal still works", async (t) => {
  const f = fixture();
  const stuck = f.add("stuck");
  const next = f.add("next");
  f.paseo.own.push(stuck);
  f.paseo.ignores = true;
  const { findAll, remove } = await serve(t, f);
  const [first, second] = await findAll(stuck, next);
  const { state, reason } = await remove(confirm(first));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /^Paseo did not remove it\./);
  assert.ok(existsSync(stuck));
  assert.equal((await remove(confirm(second))).state, "removed");
  assert.ok(!existsSync(next));
});

test("A removal that stopped halfway is not reported as removed or kept", async (t) => {
  const f = fixture();
  const forgotten = f.add("forgotten");
  const listed = f.add("listed");
  const half = f.add("half");
  f.paseo.own.push(forgotten, listed, half);
  const run = f.paseo.run;
  f.paseo.run = async (args) => {
    if (args[1] !== "archive") return run(args);
    if (args[2] === listed) {
      rmSync(listed, { recursive: true });
      return { status: "archived" };
    }
    if (args[2] === half) {
      rmSync(join(half, "readme"));
      throw Error("secret");
    }
    await run(args);
    mkdirSync(forgotten);
    throw Error("secret");
  };
  const { findAll, removeAll } = await serve(t, f);
  const reasons = [
    /folder is still there/,
    /Git still lists it/,
    /some files are deleted/,
  ];
  const rows = await findAll(forgotten, listed, half);
  const results = await removeAll(rows.map(confirm));
  for (const [i, { state, reason }] of results.entries()) {
    assert.equal(state, "unconfirmed");
    assert.match(reason ?? "", reasons[i]);
  }
});

test("A removal needs the exact request", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const { find, post } = await serve(t, f);
  const request = confirm(await find(path));
  const many = Array.from({ length: 251 }, () => request);
  for (const body of [
    ...[[], [{ id: path }], [{ ...request, force: true }], many].map(
      (worktrees) => ({ place: {}, worktrees }),
    ),
    { worktrees: [request] },
    request,
  ])
    assert.equal((await post("worktrees/remove", body)).status, 400);
  await kept(f, path);
});

// Three safe worktrees that Paseo removes, each one when the test lets it.
async function several(t: TestContext, more: Partial<Services> = {}) {
  const f = fixture(inMemory);
  const paths = ["one", "two", "three"].map((name) => f.add(name));
  f.paseo.own.push(...paths);
  const gates: (() => void)[] = [];
  const { run } = f.paseo;
  f.paseo.run = async (args) => {
    if (args[1] === "archive")
      await new Promise<void>((resolve) => gates.push(resolve));
    return run(args);
  };
  const started = (count: number) => until(() => gates.length >= count);
  const dbPath = join(f.tmp, "db.sqlite");
  const start = () => serve(t, f, [f.root], dbPath, more);
  const server = await start();
  const rows = await server.findAll(...paths);
  const ask = (worktrees = rows.map(confirm)) =>
    server.post("worktrees/remove", { place: {}, worktrees });
  return { ...f, ...server, paths, rows, gates, started, start, ask };
}

test("Removals go on one at a time without the page, and give the result of each", async (t) => {
  const f = await several(t);
  const sizes = await until(f.sizes, (sizes) => !sizes.measuring);
  assert.equal(await f.run(), null);
  const answer = await f.ask();
  assert.equal(answer.status, 200);
  const { id, results } = worktreeRun.parse(answer.body);
  assert.deepEqual(
    results.map((r) => r.worktree.id),
    f.paths,
  );
  assert.ok(isRemoving(answer.body));
  await f.started(1);
  assert.ok(f.paths.every(existsSync));

  // Another device asks for one of them, and one tries to forget the run.
  const second = await f.ask([confirm(f.rows[2])]);
  assert.equal(second.status, 409);
  assert.match(second.body.error, /already removing worktrees.*try again/);
  assert.equal((await f.post("worktrees/dismiss", { id })).status, 409);
  assert.deepEqual(
    (await f.run())!.results.map((r) => r.state),
    ["removing", "waiting", "waiting"],
  );

  // No request from here. The check that follows the last removal waits.
  let go = () => {};
  const held = new Promise<void>((resolve) => (go = resolve));
  t.after(() => go());
  memory.onAsk((name, cwd) =>
    name === "statusOf" && cwd === f.root ? held : undefined,
  );
  f.gates[0]();
  await f.started(2);
  assert.deepEqual(f.paths.map(existsSync), [false, true, true]);
  writeFileSync(join(f.paths[2], "new"), "");
  // Paseo answers and leaves the folder.
  f.paseo.ignores = true;
  f.gates[1]();
  const done = (await until(f.run, (run) => !isRemoving(run)))!;
  assert.equal(f.gates.length, 2);
  assert.equal(done.id, id);
  assert.deepEqual(
    done.results.map((r) => [r.state, r.freed]),
    [
      ["removed", sizes.sizes[f.paths[0]]],
      ["stayed", undefined],
      ["stayed", undefined],
    ],
  );
  assert.ok(done.results[0].freed);
  assert.match(done.results[1].reason!, /^Paseo did not remove it/);
  assert.match(done.results[2].reason!, /not committed.*kept/);
  assert.equal(done.results[0].reason, undefined);
  // The list without it is there at once, and a new check already runs.
  const { list, checking } = await f.known();
  assert.equal(checking, true);
  assert.ok(!list!.worktrees.some((w) => w.id === f.paths[0]));
  go();

  const gone = await f.remove(confirm(f.rows[0]));
  assert.equal(gone.state, "stayed");
  assert.match(gone.reason!, /does not list/);
});

test("The result stays until the owner dismisses it", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const { find, remove, run, post } = await serve(t, f);
  await remove(confirm(await find(path)));
  const dismiss = async (body: object) =>
    (await post("worktrees/dismiss", body)).status;
  const { id } = (await run())!;
  assert.equal(await dismiss({}), 400);
  assert.equal(await dismiss({ id, all: true }), 400);
  // Another device dismisses an older one.
  assert.equal(await dismiss({ id: crypto.randomUUID() }), 200);
  assert.equal((await run())?.id, id);
  assert.equal(await dismiss({ id }), 200);
  assert.equal(await run(), null);
  assert.equal(await dismiss({ id }), 200);
});

test("After a restart, nothing continues and Ducky says what it did not finish", async (t) => {
  const f = await several(t);
  await f.ask();
  await f.started(1);
  f.gates[0]();
  await f.started(2);
  await f.close();
  const { run, find, close } = await f.start();
  const { id, results } = (await run())!;
  assert.deepEqual(
    results.map((r) => r.state),
    ["removed", "unconfirmed", "stayed"],
  );
  assert.match(results[1].reason!, /stopped during this removal/);
  assert.match(results[2].reason!, /before it started this one.*kept/);
  // The removal that ran ends after the server.
  f.gates[1]();
  await until(() => !existsSync(f.paths[1]));
  await setTimeout(50);
  assert.equal(f.gates.length, 2);
  assert.equal((await find(f.paths[2])).group, "safe");

  assert.equal((await run())?.id, id);
  await close();
  assert.deepEqual((await (await f.start()).run())?.results, results);
});

test("An agent leaves the page with its worktree", async (t) => {
  const f = await several(t, { shared: true });
  f.paseo.agents.push(f.agent("one", f.paths[0]));
  await f.ask();
  await f.started(1);
  const agents = async () => {
    const page = await (await fetch(f.origin + "/api/snapshot")).json();
    return page.agents.map((a: { id: string }) => a.id);
  };
  assert.deepEqual(await agents(), ["one"]);
  f.paseo.agents.pop();
  f.gates[0]();
  await f.started(2);
  assert.deepEqual(await agents(), []);
});

test("A restart for an update waits for one removal, and stops the others", async (t) => {
  let sending = 0;
  let restarting = false;
  const hold = () => {
    if (restarting) return;
    sending++;
    return () => void sending--;
  };
  const f = await several(t, { updates: { hold } as Services["updates"] });
  await f.ask();
  await f.started(1);
  assert.equal(sending, 1);
  restarting = true;
  f.gates[0]();
  const { results } = (await until(f.run, (run) => !isRemoving(run)))!;
  assert.deepEqual(
    results.map((r) => r.state),
    ["removed", "stayed", "stayed"],
  );
  assert.match(results[1].reason!, /restart for an update.*kept/);
  assert.equal(sending, 0);
  assert.equal(f.gates.length, 1);
  assert.deepEqual(f.paths.map(existsSync), [false, true, true]);
});

// Worktrees with recent activity, whose tasks and pull requests the test chooses.
function owned(t: TestContext, on = inMemory) {
  const f = fixture(on);
  const dbPath = join(f.tmp, "db.sqlite");
  const [project] = link(dbPath, [
    withServices({
      sourceId: f.root,
      workspaceId: f.root,
      name: "App",
      workspaceName: "Base",
      repository: "example/app",
      tasks: { tracker: "asana", kind: "project", id: "7" },
    }),
  ]);
  // Without a state, the task cannot be read.
  const tasks = new Map<string, "open" | "complete" | undefined>();
  const pulls = new Map<string | number, Outcome["state"]>();
  const details = new Map<string | number, Partial<Outcome>>();
  const failing = new Set<string | number>();
  // As the real one, it gives an old answer unless it is asked for a fresh one.
  const answered = new Map<string | number, Outcome["state"] | undefined>();
  // After the worktrees are made: a connection that waits for Git too long is closed.
  const start = (more: Partial<Services> = {}) =>
    serve(t, f, [f.root], dbPath, {
      ...more,
      readTaskState: async (id) => {
        if (!tasks.has(id)) throw Error("secret");
        const state = tasks.get(id);
        return state && { state, title: "Task " + id };
      },
      readOutcomes: (_repository, wanted, late) =>
        new Map(
          wanted.map((item) => {
            if (failing.has(item))
              return [item, Promise.reject(Error("secret"))];
            if (late === "fresh" || !answered.has(item))
              answered.set(item, pulls.get(item));
            const state = answered.get(item);
            const number =
              typeof item === "number"
                ? item
                : 100 + [...pulls.keys()].indexOf(item);
            const url = "https://github.com/example/app/pull/" + number;
            return [
              item,
              Promise.resolve(
                state
                  ? [
                      {
                        ...{ number, url, state, isCrossRepository: false },
                        title: "Pull " + item,
                        closedAt: new Date().toISOString(),
                        ...details.get(item),
                      },
                    ]
                  : [],
              ),
            ];
          }),
        ),
    });
  const store = openProjects(dbPath);
  t.after(() => store.close());
  // A launch whose agent is not in its tool any more.
  const launched = (id: string, more: Partial<Assignment>) => {
    const requestId = crypto.randomUUID();
    const record: Assignment = {
      requestId,
      projectId: project.id,
      workspaceId: id,
      profile: "auto",
      orchestrator: "paseo",
      provider: "codex",
      agentId: "agent-" + requestId,
      status: "started",
      createdAt: old.toISOString(),
      ...more,
    };
    assert.ok(store.reserve(record, requestId));
    return record;
  };
  // Something happened there now. Two can be made in the same millisecond, and the
  // last one must still be the latest.
  let latest = 0;
  const add = (name: string, commits = 0, at?: string) => {
    const path = f.add(name, commits, at);
    latest = Math.max(Date.now(), latest + 1);
    const updatedAt = new Date(latest).toISOString();
    f.paseo.agents.push(f.agent("at-" + name, path, { updatedAt }));
    return path;
  };
  return {
    ...{ ...f, dbPath, store, start, add, launched },
    ...{ tasks, pulls, details, failing },
  };
}

test("A finished task or pull request makes its worktrees safe at once", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete").set("2", "open").set("3", undefined);
  f.pulls.set("merged", "MERGED").set("closed", "CLOSED").set(5, "MERGED");
  f.pulls.set(6, "OPEN").set("several", "MERGED");
  f.pulls.set("named", "MERGED").set("later", "MERGED");
  f.details.set("named", { taskIds: ["1", "2"] });
  // The branch went on after this merge.
  const before = new Date(old.getTime() - 86_400_000).toISOString();
  f.details.set("later", { closedAt: before });
  const expected: [string, Partial<Assignment>[], unknown[]][] = [
    ["complete", [{ taskId: "1" }], ["safe", "task-complete", ["1"]]],
    ["merged", [{ taskId: "2" }], ["safe", "pr-merged", ["2"]]],
    ["closed", [], ["safe", "pr-closed", []]],
    // Only its pull request names the tasks.
    ["named", [], ["safe", "pr-merged", ["1", "2"]]],
    ["later", [{ taskId: "2" }], ["active", undefined, ["2"]]],
    // It shares the task of the author through the pull request.
    ["reviewer", [{ prNumber: 5 }], ["safe", "pr-merged", ["1"]]],
    ["fixer", [{ prNumber: 5, taskId: "1" }], ["safe", "task-complete", ["1"]]],
    ["open", [{ taskId: "2" }], ["active", undefined, ["2"]]],
    // The pull request of one task says nothing about the other.
    [
      "several",
      [{ taskId: "1" }, { taskId: "2" }],
      ["active", undefined, ["1", "2"]],
    ],
    ["both", [{ taskId: "1", prNumber: 6 }], ["active", undefined, ["1"]]],
    ["unknown", [], ["active", undefined, []]],
    ["hidden", [{ taskId: "3" }], ["active", undefined, ["3"]]],
    ["unread", [{ taskId: "4" }], ["active", undefined, ["4"]]],
    ["failed", [{ taskId: "1", status: "failed" }], ["active", undefined, []]],
  ];
  const paths = expected.map(([name, launches]) => {
    const path = f.add(name);
    for (const launch of launches) f.launched(path, launch);
    return path;
  });
  const { findAll } = await f.start();
  const rows = await findAll(...paths);
  for (const [i, [name, , wanted]] of expected.entries()) {
    const { group, reason, taskIds } = rows[i];
    assert.deepEqual([group, reason, taskIds?.sort()], wanted, name);
  }
});

test("A finished task does not hide work that would be lost", async (t) => {
  const f = owned(t, real);
  f.tasks.set("1", "complete");
  const files = f.add("files");
  f.write(files, "new", new Date());
  const commits = f.add("commits", 2);
  const busy = f.add("busy");
  f.paseo.agents.push(f.agent("one", busy, { status: "waiting" }));
  const reviewed = f.add("reviewed", 1);
  f.push("reviewed");
  f.github.prs.set("reviewed", [pull(f.head(reviewed))]);
  const paths = [files, commits, busy, reviewed];
  for (const path of paths) f.launched(path, { taskId: "1" });
  const { findAll, removeAll } = await f.start();
  const rows = await findAll(...paths);
  assert.deepEqual(
    rows.map((w) => [w.group, w.removable]),
    [
      ["risk", false],
      ["risk", false],
      ["active", false],
      ["waiting", false],
    ],
  );
  for (const { state } of await removeAll(rows.map(confirm)))
    assert.equal(state, "stayed");
  await kept(f, files);
});

test("After a week, an open or unread task still keeps its worktree", async (t) => {
  const f = owned(t);
  f.tasks.set("2", "open").set("3", undefined);
  f.pulls.set(6, "OPEN");
  f.failing.add("offline");
  const expected: [string, Partial<Assignment>, RegExp | undefined][] = [
    ["open", { taskId: "2" }, /task is not complete/],
    ["unread", { taskId: "4" }, /could not check if its task.*refresh/],
    ["reviewer", { prNumber: 6 }, /pull request is still open/],
    ["offline", {}, /could not check if its pull request.*refresh/],
    // This account cannot see it, so it may be open.
    ["hidden", { taskId: "3" }, /could not check if its task.*refresh/],
    ["free", {}, undefined],
  ];
  // No agent, and all commits are a month old.
  const paths = expected.map(([name, launch]) => {
    const path = join(f.tmp, name);
    f.on.addWorktree(f.root, path, { create: name });
    if (Object.keys(launch).length) f.launched(path, launch);
    return path;
  });
  const { findAll } = await f.start();
  const rows = await findAll(...paths);
  assert.deepEqual(
    rows.map((w) => w.group),
    ["waiting", "unknown", "waiting", "unknown", "unknown", "safe"],
  );
  assert.equal(rows[5].reason, "inactive");
  for (const [i, [name, , note]] of expected.entries())
    if (note) assert.match(rows[i].note ?? "", note, name);
  assert.doesNotMatch(JSON.stringify(rows), /secret/);
});

test("A worktree with nothing to lose is recent from an hour to a week after its last use", async (t) => {
  const f = owned(t);
  const day = 24;
  const expected: [string, number, unknown[]][] = [
    ["now", 0.9, ["active", false, undefined]],
    ["earlier", 1.1, ["recent", true, undefined]],
    ["days", 6.9 * day, ["recent", true, undefined]],
    ["week", 7.1 * day, ["safe", true, "inactive"]],
  ];
  const paths = expected.map(([name, hours]) => used(f, name, hours));
  // An agent counts as much as a commit.
  for (const [name, hours, wanted] of expected.slice(0, 2)) {
    const path = used(f, "visited-" + name, 30 * day);
    visit(f, path, hours);
    expected.push(["visited-" + name, hours, wanted]);
    paths.push(path);
  }
  const rows = await (await f.start()).findAll(...paths);
  for (const [i, [name, hours, wanted]] of expected.entries()) {
    const { group, removable, reason, note, activeAt } = rows[i];
    assert.deepEqual([group, removable, reason], wanted, name);
    assert.equal(note, undefined, name);
    const late = Date.parse(activeAt!) - hoursAgo(hours).getTime();
    assert.ok(Math.abs(late) < 60_000, name);
  }
});

// What makes a recent worktree stay, and the reason that a removal then gives.
const stops: [
  string,
  RegExp,
  (f: ReturnType<typeof owned>, path: string) => unknown,
][] = [
  // GitHub, Paseo, Orca and a lock. The rules treat the other doubts in the same way.
  ...doubts.slice(0, 4),
  [
    "it has a file that is not committed",
    /files.*not committed/,
    (f, path) => f.write(path, "new"),
  ],
  [
    "it has a commit that is not on GitHub",
    /commits.*not on GitHub/,
    (f) => f.github.branches.delete("topic"),
  ],
  ...["running", "waiting"].map((status): (typeof stops)[number] => [
    `an agent is ${status} there`,
    /agent is working/,
    (f, path) => f.paseo.agents.push(f.agent("one", path, { status })),
  ]),
  [
    "an agent worked there in the last hour",
    /used in the last hour/,
    (f, path) => visit(f, path, 0.9),
  ],
  [
    "its task is open",
    /task is not complete/,
    (f, path) => {
      f.tasks.set("2", "open");
      f.launched(path, { taskId: "2" });
    },
  ],
  [
    "its task cannot be read",
    /could not check if its task/,
    (f, path) => f.launched(path, { taskId: "4" }),
  ],
  [
    "its branch has an open pull request",
    /pull request is open/,
    (f, path) => f.github.prs.set("topic", [pull(f.head(path))]),
  ],
  [
    "the pull request that it reviews is open",
    /pull request is still open/,
    (f, path) => {
      f.pulls.set(6, "OPEN");
      f.launched(path, { prNumber: 6 });
    },
  ],
  [
    "its pull request cannot be read",
    /could not check if its pull request/,
    (f) => f.failing.add("topic"),
  ],
  [
    "the owner chose to keep it",
    /chose to keep it/,
    (f, path) => mark(f, path),
  ],
  [
    "a project uses it",
    /project in Ducky/,
    (f, path) =>
      link(f.dbPath, [
        {
          ...{ sourceId: f.root, workspaceId: path, name: "App" },
          ...{ workspaceName: "Linked", repository: "example/app" },
          tasks: { tracker: "asana", kind: "project", id: "8" },
        },
      ]),
  ],
  [
    "another worktree is inside it",
    /worktree is inside it/,
    (f, path) =>
      f.on.addWorktree(f.root, join(path, "ignored"), { create: "inner" }),
  ],
];
for (const [name, expected, prepare] of stops)
  test(`A recent worktree stays when ${name}`, async (t) => {
    const f = owned(t, real);
    const path = used(f, "topic", 2);
    const { find, list, remove } = await f.start();
    assert.equal((await find(path)).group, "recent");
    prepare(f, path);
    const row = (await list()).worktrees.find((w) => w.branch === "topic");
    assert.ok(row);
    // The page itself leaves out the ones that the owner keeps.
    assert.ok(!row.removable || row.kept);
    // Selected before that, but at the commit and the path that it has now.
    const { state, reason } = await remove({
      ...confirm(row),
      group: "recent",
    });
    assert.equal(state, "stayed");
    assert.match(reason ?? "", expected);
    assert.doesNotMatch(reason ?? "", /secret/);
    assert.ok(existsSync(path));
    assert.deepEqual([...f.paseo.writes, ...f.orca.writes], []);
  });

test("The main checkout and one with submodules are never recent", async (t) => {
  const f = fixture();
  const path = addSubmodule(f);
  for (const cwd of [f.root, path]) visit(f, cwd, 2);
  const { find, findAll, removeAll } = await serve(t, f);
  const rows = await findAll(f.root, path);
  const results = await removeAll(
    rows.map((row) => ({ ...confirm(row), group: "recent" })),
  );
  for (const [i, note] of [/main checkout/, /submodules/].entries()) {
    assert.deepEqual([rows[i].group, rows[i].removable], ["active", false]);
    assert.equal(results[i].state, "stayed");
    assert.match(results[i].reason ?? "", note);
    await kept(f, rows[i].id);
  }
  // Paseo can remove them.
  f.paseo.own.push(path);
  assert.equal((await find(path)).group, "recent");
});

test("Only a request for a recent worktree removes one, and its branch stays", async (t) => {
  const f = fixture();
  const path = used(f, "topic", 2);
  const { find, remove, removeAll } = await serve(t, f);
  const row = await find(path);
  const others = worktreeGroup.options.filter((group) => group !== "recent");
  const results = await removeAll(
    others.map((group) => ({ ...confirm(row), group })),
  );
  for (const [i, group] of others.entries()) {
    assert.equal(results[i].state, "stayed", group);
    assert.match(
      results[i].reason ?? "",
      group === "missing" ? /folder is back/ : /used in the last 7 days/,
      group,
    );
  }
  await kept(f, path);

  assert.equal((await remove(confirm(row))).state, "removed");
  assert.ok(!existsSync(path));
  assert.ok(!(await f.on.git.worktrees(f.root)).has(path));
  assert.equal(f.on.id(f.root, "topic"), row.head);
});

test("A recent worktree whose task was completed still needs an hour without activity", async (t) => {
  const f = owned(t, real);
  f.tasks.set("1", "complete");
  const late = used(f, "late", 0.9);
  const quiet = used(f, "quiet", 2);
  const { find, findAll, removeAll } = await f.start();
  assert.equal((await find(quiet)).group, "recent");
  for (const path of [late, quiet]) f.launched(path, { taskId: "1" });
  const rows = await findAll(late, quiet);
  for (const { group } of rows) assert.equal(group, "safe");
  // Selected before the task was complete.
  const [first, second] = await removeAll(
    rows.map((row) => ({ ...confirm(row), group: "recent" })),
  );
  assert.equal(first.state, "stayed");
  assert.match(first.reason ?? "", /used in the last hour/);
  await kept(f, late);
  assert.equal(second.state, "removed");
  assert.ok(!existsSync(quiet));
  assert.equal(f.on.id(f.root, "quiet"), rows[1].head);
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

test("A removal reads the task again, and says how much space it freed", async (t) => {
  const f = owned(t, real);
  f.tasks.set("1", "complete");
  const path = f.add("topic");
  writeFileSync(join(path, "ignored"), Buffer.alloc(300_000, 1));
  f.launched(path, { taskId: "1" });
  const { find, remove, sizes: readSizes } = await f.start();
  const row = await find(path);
  assert.equal(row.group, "safe");
  const measured = async () =>
    (await until(readSizes, (sizes) => !sizes.measuring)).sizes[path]!;
  const size = await measured();
  assert.ok(size >= 300_000 && size < 600_000, String(size));

  f.tasks.set("1", "open");
  const { state, reason } = await remove(confirm(row));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /task is not complete.*kept/);
  await kept(f, path);

  f.tasks.set("1", "complete");
  await find(path);
  assert.equal(await measured(), size);
  assert.deepEqual(await remove(confirm(row)), {
    worktree: confirm(row),
    state: "removed",
    freed: size,
  });
  assert.ok(!existsSync(path));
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

test("The release of a long-lived branch does not finish its worktree", async (t) => {
  const f = owned(t);
  f.pulls.set("develop", "MERGED");
  const path = f.add("develop");
  const row = await (await f.start()).find(path);
  assert.deepEqual([row.group, row.reason], ["active", undefined]);
});

test("A removal reads the pull request again", async (t) => {
  const f = owned(t, real);
  f.pulls.set("topic", "CLOSED");
  const path = f.add("topic");
  const { find, remove } = await f.start();
  const row = await find(path);
  assert.deepEqual([row.group, row.reason], ["safe", "pr-closed"]);
  f.pulls.set("topic", "OPEN");
  const { state, reason } = await remove(confirm(row));
  assert.equal(state, "stayed");
  assert.match(reason ?? "", /pull request is still open/);
  await kept(f, path);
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

const paths = (worktrees: Worktree[]) => worktrees.map((w) => w.id).sort();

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

test("Each worktree has the title of its work, or else its branch", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete").set("2", "open").set("3", undefined);
  f.pulls.set("merged", "MERGED").set("review", "MERGED").set(5, "CLOSED");
  f.failing.add("offline");
  // Without an agent, and a month old.
  const plain = (name: string) => {
    const path = join(f.tmp, name);
    f.on.addWorktree(f.root, path, { create: name });
    return path;
  };
  const finished = plain("finished");
  f.launched(finished, { taskId: "1" });
  // The first task cannot be read, and this account cannot see the second.
  const second = plain("second");
  for (const taskId of ["4", "3", "2"]) f.launched(second, { taskId });
  const review = f.add("review", 1);
  f.push("review");
  f.github.prs.set("review", [pull(f.head(review), { title: "In review" })]);
  const talked = f.add("talked");
  f.paseo.agents.push(
    f.agent("last", talked, { updatedAt: "2999-01-01T00:00:00.000Z" }),
    f.agent("first", talked),
  );
  const offline = f.add("offline");
  f.launched(offline, { taskId: "4" });
  const detached = join(f.tmp, "detached");
  f.on.addWorktree(f.root, detached, { detach: "HEAD" });
  const closed = plain("closed");
  f.launched(closed, { prNumber: 5 });
  const expected = new Map([
    [finished, "Task 1"],
    [second, "Task 2"],
    [review, "In review"],
    [f.add("merged"), "Pull merged"],
    [closed, "Pull 5"],
    [talked, "Agent last"],
    [offline, "Agent at-offline"],
    [plain("empty"), "empty"],
    [detached, "No branch · " + f.head(f.root).slice(0, 7)],
  ]);
  const rows = await (await f.start()).findAll(...expected.keys());
  assert.deepEqual(new Map(rows.map((w) => [w.id, w.title])), expected);
});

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
  const [main, ...rows] = await findAll(f.root, ...paths);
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

test("A removal stops when the owner keeps the worktree at the last moment", async (t) => {
  const f = fixture(inMemory);
  const path = f.add("topic");
  const run = f.paseo.run;
  let checks = 0;
  f.paseo.run = async (args) => {
    // The second check of a removal is after the answer of GitHub.
    if (args[0] === "project" && ++checks === 2) mark(f, path);
    return run(args);
  };
  const { find, remove } = await serve(t, f);
  checks = -100;
  const row = await find(path);
  checks = 0;
  const { state, reason } = await remove(confirm(row));
  // One more for the check that follows.
  assert.equal(checks, 3);
  assert.equal(state, "stayed");
  assert.match(reason!, /chose to keep it/);
  await kept(f, path);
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
