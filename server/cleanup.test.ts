import { checkout } from "./fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { folder, link, prepared } from "./prepared.fixture.ts";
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
import {
  worktreeList,
  worktreeSizes,
  type Worktree,
  type WorktreeRemoval,
  type WorktreeSizes,
} from "../shared/schema/worktrees.ts";
import { launchBranch } from "../shared/launch.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { createOrca } from "./orchestrators/orca.ts";
import { createPaseo } from "./orchestrators/paseo.ts";
import { createDucky } from "./server.ts";
import { type Services } from "./services.ts";
import { type Outcome } from "./sources/outcomes.ts";
import { createSources } from "./sources/index.ts";
import { openKept } from "./storage/kept.ts";
import { openProgress } from "./storage/progress.ts";
import { openProjects } from "./storage/projects.ts";

process.env.PASEO_HOME = folder("paseo-home");
delete process.env.PASEO_HOST;

// Records every Git command of the server, then runs it.
const bin = folder("git");
const commandLog = join(bin, "log");
const realGit = execFileSync("which", ["git"], { encoding: "utf8" }).trim();
writeFileSync(commandLog, "");
writeFileSync(
  join(bin, "git"),
  `#!/bin/sh\nprintf '%s\\n' "$*" >> '${commandLog}'\nexec '${realGit}' "$@"\n`,
  { mode: 0o755 },
);
process.env.PATH = bin + ":" + process.env.PATH;

const old = new Date(Date.now() - 30 * 86_400_000);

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

// Everything here happened a month ago, so nothing looks in use.
const git = (cwd: string, ...args: string[]) =>
  execFileSync(
    realGit,
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
    {
      cwd,
      stdio: "pipe",
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: old.toISOString(),
        GIT_COMMITTER_DATE: old.toISOString(),
      },
    },
  ).trim();

const write = (cwd: string, name: string, date = old) => {
  writeFileSync(join(cwd, name), name);
  utimesSync(join(cwd, name), date, date);
};

let base = "";
const newCheckout = prepared("cleanup", (tmp) => {
  const root = join(tmp, "app");
  git(tmp, "init", "-q", "-b", "main", root);
  git(root, "config", "remote.origin.url", "git@github.com:example/app.git");
  write(root, "readme");
  write(root, ".gitignore");
  writeFileSync(join(root, ".gitignore"), "ignored\n");
  git(root, "add", ".");
  git(root, "commit", "-q", "-m", "Work 1");
  git(root, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(
    root,
    "symbolic-ref",
    "refs/remotes/origin/HEAD",
    "refs/remotes/origin/main",
  );
  base = git(root, "rev-parse", "HEAD");
});

function fixture() {
  const tmp = newCheckout();
  const root = join(tmp, "app");
  const head = (cwd: string) => git(cwd, "rev-parse", "HEAD");
  // With the same date and message, two branches would share one commit.
  let number = 1;
  const commit = (cwd: string) =>
    git(cwd, "commit", "-q", "--allow-empty", "-m", "Work " + ++number);
  // A worktree on its own branch, with this many commits that are nowhere else.
  const add = (name: string, commits = 0, path = join(tmp, name)) => {
    git(root, "worktree", "add", "-q", "-b", name, path);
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
        const range = `${github.branches.get(name)}..${oid}`;
        const aheadBy = Number(git(root, "rev-list", "--count", range));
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
    git(root, "update-ref", "refs/remotes/origin/" + name, name);
    github.branches.set(name, git(root, "rev-parse", name));
  };

  const remove = (path: string) => git(root, "worktree", "remove", path);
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
      if (!paseo.ignores) remove(args[2]);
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
      remove(args[3].slice("path:".length));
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
    tmp,
    root,
    git,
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

async function serve(
  t: TestContext,
  f: Fixture,
  enabled = [f.root],
  dbPath = join(f.tmp, "db.sqlite"),
  more: Partial<Services> = {},
) {
  const none = { tasks: [], prs: [], issues: [], errors: {} };
  const server = createDucky({
    ...fakeServices,
    orchestrators: [createOrca(f.orca.run), createPaseo(f.paseo.run)],
    readOpenPR: async () => undefined,
    readTaskDetail: async (id) => ({ id, title: "Task", url: "" }),
    readTaskPRs: async () => ({ prs: [], partial: false }),
    checkIssues: async () => {},
    getAsanaProject: async (id, asanaKind) => ({ id, name: "In", asanaKind }),
    searchAsanaProjects: async () => [],
    readProjectSources: async () => none,
    readSources: async () => none,
    readPublished: createSources(f.github.run).readPublished,
    readTrace: async () => "",
    dbPath,
    ...more,
  }).local.listen(0, "127.0.0.1");
  t.after(() => server.close());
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
  const keep = (id: string, kept = true) =>
    post("worktrees/keep", { id, kept });
  const remove = (request: WorktreeRemoval) =>
    post("worktrees/remove", request);
  return { post, list, listOf, find, findAll, sizes, keep, remove };
}

const confirm = ({ id, head, group }: Worktree): WorktreeRemoval => ({
  id,
  head,
  missing: group === "missing",
});

const kept = (f: Fixture, path: string) => {
  assert.ok(existsSync(path));
  assert.ok(f.git(f.root, "worktree", "list").includes(path));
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
  assert.equal((await remove(confirm(row))).status, 409);
  kept(f, path);
});

test("A pull request from a fork counts only at the same commit", async (t) => {
  const f = fixture();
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
  const f = fixture();
  const path = f.add("topic");
  const { find } = await serve(t, f);
  assert.equal((await find(path)).group, "safe");
});

for (const [name, note, prepare] of doubts)
  test(`A worktree is unknown and stays when ${name}`, async (t) => {
    const f = fixture();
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
    const { status, body } = await remove(confirm(row));
    assert.equal(status, 409);
    assert.match(body.error, note);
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
  assert.equal((await remove(confirm(row))).status, 409);
  assert.ok(existsSync(join(path, "new")));
});

test("Without GitHub, the last fetch does not say how many commits are missing", async (t) => {
  const f = fixture();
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
  const { post, find, findAll, remove } = await serve(t, f);
  const bound = await post("projects", {
    sourceId: f.root,
    workspaceId: linked,
    tasks: { tracker: "asana", kind: "project", id: "7" },
  });
  assert.equal(bound.status, 200);
  const notes = [/main checkout/, /project in Ducky/, /inside it/];
  const [free, ...rows] = await findAll(inner, f.root, linked, outer);
  assert.equal(free.group, "safe");
  for (const [i, row] of rows.entries()) {
    const path = row.id;
    assert.deepEqual([row.group, row.removable], ["kept", false], path);
    const { status, body } = await remove({
      id: path,
      head: row.head,
      missing: false,
    });
    assert.equal(status, 409);
    assert.match(body.error, notes[i]);
    kept(f, path);
  }

  rmSync(linked, { recursive: true });
  const row = await find(linked);
  assert.deepEqual([row.group, row.removable], ["missing", false]);
  assert.match(row.note ?? "", /project in Ducky.*Restore its folder/);
  assert.equal((await remove(confirm(row))).status, 409);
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
  assert.equal((await remove(confirm(missing))).status, 200);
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
    assert.equal((await remove(confirm(row))).status, 409);
    kept(f, path);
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
  assert.equal((await remove(confirm(row))).status, 409);
  kept(f, path);

  rmSync(path, { recursive: true });
  const missing = await find(path);
  assert.deepEqual([missing.group, missing.removable], ["missing", false]);
  assert.match(missing.note ?? "", /only in its history.*restore its folder/);
  assert.equal((await remove(confirm(missing))).status, 409);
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
  const { findAll, remove } = await serve(t, f);
  const [free, ...rows] = await findAll(clean, staged, merging);
  for (const [i, row] of rows.entries()) {
    const path = row.id;
    const note = [/staged changes/, /merge is not finished/][i];
    assert.deepEqual([row.group, row.removable], ["missing", false]);
    assert.match(row.note ?? "", note);
    assert.equal((await remove(confirm(row))).status, 409);
    assert.ok(f.git(f.root, "worktree", "list").includes(path));
  }
  // Its branch stays, so GitHub has nothing to confirm.
  f.github.down = true;
  assert.equal((await remove(confirm(free))).status, 200);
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
  assert.equal((await remove(confirm(row))).status, 409);
  kept(f, path);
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
  assert.equal((await remove(confirm(row))).status, 409);
  assert.ok(existsSync(join(inner, "new")));
  kept(f, outer);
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
  const { find, findAll, remove } = await serve(t, f);

  const [row, ...others] = await findAll(branch, lost, locked);
  assert.deepEqual([row.group, row.removable], ["missing", true]);
  assert.deepEqual(await remove(confirm(row)), {
    status: 200,
    body: { removed: true },
  });
  assert.deepEqual(f.paseo.writes, []);
  assert.equal(f.git(f.root, "rev-parse", "topic"), row.head);

  for (const row of others) {
    assert.deepEqual([row.group, row.removable], ["missing", false]);
    assert.equal((await remove(confirm(row))).status, 409);
  }
  assert.equal(
    f.git(f.root, "worktree", "list", "--porcelain").match(/^worktree /gm)
      ?.length,
    3,
  );

  f.github.heads.set(head, [pull(head, { state: "MERGED" })]);
  assert.equal((await remove(confirm(await find(lost)))).status, 200);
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
    "a missing folder",
    /folder is gone/,
    (_, path) => rmSync(path, { recursive: true }),
  ],
];
for (const [name, reason, change] of changes)
  test(`A removal stops after ${name}`, async (t) => {
    const f = fixture();
    const path = f.add("topic");
    f.paseo.own.push(path);
    const { find, remove } = await serve(t, f);
    const row = await find(path);
    assert.equal(row.removable, true);
    change(f, path);
    const { status, body } = await remove(confirm(row));
    assert.equal(status, 409);
    assert.match(body.error, reason);
    assert.ok(f.git(f.root, "worktree", "list").includes(path));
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
for (const [name, reason, change] of during)
  test(`A removal stops after ${name} while GitHub answers`, async (t) => {
    const f = fixture();
    const path = f.add("topic", 1);
    f.push("topic");
    const { find, remove } = await serve(t, f);
    const row = await find(path);
    assert.equal(row.removable, true);
    const has = f.github.branches.has.bind(f.github.branches);
    let done = false;
    f.github.branches.has = (branch) => {
      if (!done) change(f, path);
      done = true;
      return has(branch);
    };
    const { status, body } = await remove(confirm(row));
    assert.ok(done);
    assert.equal(status, 409);
    assert.match(body.error, reason);
    kept(f, path);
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
  assert.equal((await remove(confirm(row))).status, 409);
  kept(f, path);
});

test("A folder that came back is not forgotten", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  const { find, remove } = await serve(t, f);
  execFileSync("mv", [path, path + "-away"]);
  const row = await find(path);
  assert.equal(row.group, "missing");
  execFileSync("mv", [path + "-away", path]);
  const { status, body } = await remove(confirm(row));
  assert.equal(status, 409);
  assert.match(body.error, /folder is back/);
  kept(f, path);
});

test("Each tool removes its own worktrees without force, and the branches stay", async (t) => {
  const f = fixture();
  const names = ["paseo", "orca", "git"];
  const [paseo, orca, plain] = names.map((name) => f.add(name, 1));
  names.forEach(f.push);
  f.paseo.own.push(paseo);
  // Orca lists every worktree of the repository.
  f.orca.own.push(paseo, orca);
  const { list, remove } = await serve(t, f);
  writeFileSync(commandLog, "");
  const rows = (await list()).worktrees.filter((w) => w.id !== f.root);
  assert.deepEqual(
    new Map(rows.map((w) => [w.id, w.manager])),
    new Map([
      [paseo, "paseo"],
      [orca, "orca"],
      [plain, undefined],
    ]),
  );
  for (const row of rows)
    assert.equal((await remove(confirm(row))).status, 200);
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
    ["worktree remove " + plain],
  );
  for (const command of commands)
    assert.doesNotMatch(command, /(^| )(--force|-f|--delete-branch|-D)( |$)/);
  const { status, body } = await remove(confirm(rows[0]));
  assert.equal(status, 409);
  assert.match(body.error, /does not list/);
});

test("A tool that leaves the folder is not believed, and the next removal still works", async (t) => {
  const f = fixture();
  const stuck = f.add("stuck");
  const next = f.add("next");
  f.paseo.own.push(stuck);
  f.paseo.ignores = true;
  const { findAll, remove } = await serve(t, f);
  const [first, second] = await findAll(stuck, next);
  const { status, body } = await remove(confirm(first));
  assert.equal(status, 409);
  assert.match(body.error, /^Paseo did not remove it\./);
  assert.ok(existsSync(stuck));
  assert.equal((await remove(confirm(second))).status, 200);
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
  const { findAll, remove } = await serve(t, f);
  const reasons = [
    /folder is still there/,
    /Git still lists it/,
    /some files are deleted/,
  ];
  const rows = await findAll(forgotten, listed, half);
  for (const [i, row] of rows.entries()) {
    const { status, body } = await remove(confirm(row));
    assert.equal(status, 502);
    assert.match(body.error, reasons[i]);
  }
});

test("A removal needs the exact request", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  const { find, post } = await serve(t, f);
  const request = confirm(await find(path));
  for (const body of [{ id: path }, { ...request, force: true }])
    assert.equal((await post("worktrees/remove", body)).status, 400);
  kept(f, path);
});

// Worktrees with recent activity, whose tasks and pull requests the test chooses.
function owned(t: TestContext) {
  const f = fixture();
  const dbPath = join(f.tmp, "db.sqlite");
  const [project] = link(dbPath, [
    {
      sourceId: f.root,
      workspaceId: f.root,
      name: "App",
      workspaceName: "Base",
      repository: "example/app",
      tasks: { tracker: "asana", kind: "project", id: "7" },
    },
  ]);
  // Without a state, the task cannot be read.
  const tasks = new Map<string, "open" | "complete" | undefined>();
  const pulls = new Map<string | number, Outcome["state"]>();
  const details = new Map<string | number, Partial<Outcome>>();
  const failing = new Set<string | number>();
  // As the real one, it gives an old answer unless it is asked for a fresh one.
  const answered = new Map<string | number, Outcome["state"] | undefined>();
  // After the worktrees are made: a connection that waits for Git too long is closed.
  const start = () =>
    serve(t, f, [f.root], dbPath, {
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
  // Something happened there now.
  const add = (name: string, commits = 0, at?: string) => {
    const path = f.add(name, commits, at);
    f.paseo.agents.push(
      f.agent("at-" + name, path, { updatedAt: new Date().toISOString() }),
    );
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
  const f = owned(t);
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
  const { findAll, remove } = await f.start();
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
  for (const row of rows)
    assert.equal((await remove(confirm(row))).status, 409);
  kept(f, files);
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
    f.git(f.root, "worktree", "add", "-q", "-b", name, path);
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

test("The branch of a launch names its task when its folder has another path", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete");
  const { requestId } = f.launched("/elsewhere", { taskId: "1" });
  const path = join(f.tmp, "moved");
  const branch = launchBranch(requestId);
  f.git(f.root, "worktree", "add", "-q", "-b", branch, path);
  assert.deepEqual(
    (await (await f.start()).find(path)).reason,
    "task-complete",
  );
});

test("A removal reads the task again, and says how much space it freed", async (t) => {
  const f = owned(t);
  f.tasks.set("1", "complete");
  const path = f.add("topic");
  writeFileSync(join(path, "ignored"), Buffer.alloc(300_000, 1));
  f.launched(path, { taskId: "1" });
  const { find, remove, sizes: readSizes } = await f.start();
  const row = await find(path);
  assert.equal(row.group, "safe");
  let sizes: WorktreeSizes;
  do sizes = await readSizes();
  while (sizes.measuring);
  const size = sizes.sizes[path]!;
  assert.ok(size >= 300_000 && size < 600_000, String(size));

  f.tasks.set("1", "open");
  const { status, body } = await remove(confirm(row));
  assert.equal(status, 409);
  assert.match(body.error, /task is not complete.*kept/);
  kept(f, path);

  f.tasks.set("1", "complete");
  assert.deepEqual(await remove(confirm(row)), {
    status: 200,
    body: { removed: true, freed: size },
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
  const path = f.add(launchBranch(requestId), 0, join(f.tmp, "run"));
  const row = await (await f.start()).find(path);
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
  const f = owned(t);
  f.pulls.set("topic", "CLOSED");
  const path = f.add("topic");
  const { find, remove } = await f.start();
  const row = await find(path);
  assert.deepEqual([row.group, row.reason], ["safe", "pr-closed"]);
  f.pulls.set("topic", "OPEN");
  const { status, body } = await remove(confirm(row));
  assert.equal(status, 409);
  assert.match(body.error, /pull request is still open/);
  kept(f, path);
});

// Two projects with the same name, each with its own repository and page.
function neighbours() {
  const f = fixture();
  const other = join(f.tmp, "other");
  mkdirSync(other);
  f.git(other, "init", "-q", "-b", "main");
  f.git(other, "remote", "add", "origin", "git@github.com:example/other.git");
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

test(
  "A project lists its own worktrees, and does not wait for the others",
  { timeout: 30_000 },
  async (t) => {
    const f = neighbours();
    const topic = f.add("topic");
    const outer = f.add("outer");
    const inner = join(outer, "ignored", "inner");
    f.git(f.other, "worktree", "add", "-q", "-b", "inner", inner);
    const { readPublished } = createSources(f.github.run);
    let answer = () => {};
    const silent = new Promise<void>((resolve) => (answer = resolve));
    t.after(() => answer());
    const asked: string[] = [];
    const { list, listOf, remove } = await serve(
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
    assert.equal((await remove(confirm(around))).status, 409);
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
  let sizes: WorktreeSizes;
  do sizes = await read();
  while (sizes.measuring);
  const size = sizes.sizes[topic];
  assert.ok(size, String(size));

  assert.equal((await listOf(f.theirs)).status, 200);
  assert.equal((await read()).sizes[topic], size);
  // Its own list forgets it, once it is gone.
  f.git(f.root, "worktree", "remove", topic);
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
  const f = fixture();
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
    const f = fixture();
    const path = f.add("topic");
    const { readPublished } = createSources(f.github.run);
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
    assert.equal((await remove(confirm(row))).status, 200);
    assert.deepEqual(paths((await list()).worktrees), [f.root]);
    answer();
    assert.equal((await before).worktrees.length, 2);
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
    f.git(f.root, "worktree", "add", "-q", "-b", name, path);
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
  f.git(f.root, "worktree", "add", "-q", "--detach", detached);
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
    f.git(f.root, "worktree", "add", "-q", "-b", name, path);
    return path;
  };
  const outer = plain("outer");
  plain("inner", join(outer, "ignored"));
  const recent = f.add("recent");
  plain("in", join(recent, "ignored"));
  const missing = plain("missing");
  rmSync(missing, { recursive: true });
  const locked = plain("locked");
  f.git(f.root, "worktree", "lock", locked);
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
  assert.match(refused.body.error, /^It was used in the last 7 days\./);
});

test("Ducky keeps the worktree that the owner chose, until the owner changes that", async (t) => {
  const f = fixture();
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
  const { status, body } = await remove(request);
  assert.equal(status, 409);
  assert.equal(body.error, "You chose to keep it. Ducky kept this worktree.");
  kept(f, path);

  for (let i = 0; i < 2; i++)
    assert.equal((await keep(path, false)).status, 200);
  assert.deepEqual(facts(await find(path)), ["safe", false, true]);
  assert.equal((await remove(request)).status, 200);
});

test("A choice to keep goes away with its worktree, and not before", async (t) => {
  const f = fixture();
  const path = f.add("topic");
  const { keep, find, list, remove } = await serve(t, f);
  assert.equal((await keep(path)).status, 200);
  const again = () => f.git(f.root, "worktree", "add", "-q", path, "topic");

  // Git cannot say what is there.
  const config = join(f.root, ".git", "config");
  const saved = readFileSync(config, "utf8");
  writeFileSync(config, saved + "[broken\n");
  assert.equal((await list()).errors.length, 1);
  writeFileSync(config, saved);
  assert.equal((await find(path)).kept, true);

  // Its folder can come back.
  rmSync(path, { recursive: true });
  const missing = await find(path);
  assert.deepEqual([missing.group, missing.kept], ["missing", true]);
  assert.equal((await remove(confirm(missing))).status, 200);
  again();
  assert.equal((await find(path)).kept, false);

  // Removed outside Ducky.
  assert.equal((await keep(path)).status, 200);
  f.git(f.root, "worktree", "remove", path);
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
  const f = fixture();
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
  const { status, body } = await remove(confirm(row));
  assert.equal(checks, 2);
  assert.equal(status, 409);
  assert.match(body.error, /chose to keep it/);
  kept(f, path);
});

// The first check waits until the test lets GitHub answer.
function slowGitHub(t: TestContext, f: Fixture) {
  const { readPublished } = createSources(f.github.run);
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
  "A check that began before a choice to keep is not the answer after it",
  { timeout: 30_000 },
  async (t) => {
    const f = fixture();
    const path = f.add("topic");
    const github = slowGitHub(t, f);
    const { find, keep, list } = await serve(
      t,
      f,
      undefined,
      undefined,
      github.more,
    );
    const before = list();
    await github.started;
    assert.equal((await keep(path)).status, 200);
    assert.equal((await find(path)).kept, true);
    github.answer();
    assert.equal((await before).worktrees.length, 2);
  },
);

test(
  "A choice to keep during a check does not lose the sizes",
  { timeout: 30_000 },
  async (t) => {
    const f = fixture();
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
