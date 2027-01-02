import "../testing/setup.ts";
import assert from "node:assert/strict";
import { folder } from "../testing/folder.ts";
import { newDatabase } from "../testing/database.ts";
import { fakeServices } from "./services.fixture.ts";
import { link, prepared } from "./prepared.fixture.ts";
import { type TestContext } from "node:test";
import { once } from "node:events";
import { existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  isRemoving,
  worktreeCheck,
  worktreeList,
  worktreeRemoval,
  worktreeRun,
  worktreeSizes,
  type Worktree,
  type WorktreeRemoval,
} from "../shared/schema/worktrees.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { createOrca } from "../services/orca/server.ts";
import { createPaseo } from "../services/paseo/server.ts";
import { realGit, type Git } from "./git.ts";
import { realAuthor, run } from "./real-git.fixture.ts";
import { memory, type Author } from "./repositories.fixture.ts";
import { openPage } from "./page.fixture.ts";
import { type Services } from "./services.ts";
import { type Outcome } from "../services/github/outcomes.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";
import { openKept } from "./storage/kept.ts";
import { openProjects } from "./storage/projects.ts";
import { withServices } from "../shared/services.ts";

process.env.PASEO_HOME = folder("paseo-home");
delete process.env.PASEO_HOST;

export const old = new Date(Date.now() - 30 * 86_400_000);

// The dates of Git, also for the repositories in memory. Everything here happened a month
// ago, so nothing looks in use.
process.env.GIT_AUTHOR_DATE = old.toISOString();
process.env.GIT_COMMITTER_DATE = old.toISOString();

// Where a test has its repositories. Each refusal that protects work and each removal is
// also tested with the real Git. The rest is about lists, titles and results.
type On = Author & { git: Git };

export const real: On = { ...realAuthor, git: realGit };

export const inMemory: On = memory;

type FakePR = {
  number: number;
  title: string;
  url: string;
  state: string;
  headRefOid: string;
  isCrossRepository: boolean;
};

export const pull = (
  headRefOid: string,
  extra: Partial<FakePR> = {},
): FakePR => ({
  number: 7,
  title: "Topic",
  url: "https://github.com/example/app/pull/7",
  state: "OPEN",
  headRefOid,
  isCrossRepository: false,
  ...extra,
});

export const write = (cwd: string, name: string, date = old) => {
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

export function fixture(on = real) {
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

export type Fixture = ReturnType<typeof fixture>;

export async function until<T>(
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

export async function serve(
  t: TestContext,
  f: Fixture,
  enabled = [f.root],
  dbPath = join(f.tmp, "db.sqlite"),
  more: Partial<Services> = {},
) {
  const none = { tasks: [], prs: [], errors: {} };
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
  const { csrf, local: server } = openPage({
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
    checkTasks: async ({ tasks }) => (tasks.id ? { name: "In" } : {}),
    searchTasks: async () => [],
    readProjectSources: async () => none,
    readSources: async () => none,
    readPublished: sourcesOf((command, args) => f.github.run(command, args))
      .readPublished,
    dbPath: newDatabase(dbPath),
    ...more,
  });
  server.listen(0, "127.0.0.1");
  t.after(() => {
    isOver = true;
    server.close();
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  await (await fetch(origin + "/api/snapshot")).json();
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

export const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000);

// A worktree with nothing to lose, whose last commit was made this many hours ago.
export function used(f: Fixture, name: string, hours: number) {
  const path = join(f.tmp, name);
  f.on.addWorktree(f.root, path, { create: name });
  f.on.commit(path, "Late", Math.floor(hoursAgo(hours).getTime() / 1000));
  f.push(name);
  return path;
}

// An agent that does nothing now, and did something there this many hours ago.
export const visit = (f: Fixture, path: string, hours: number) =>
  f.paseo.agents.push(
    f.agent("visitor", path, { updatedAt: hoursAgo(hours).toISOString() }),
  );

export const confirm = (row: Worktree) => worktreeRemoval.strip().parse(row);

export const kept = async (f: Fixture, path: string) => {
  assert.ok(existsSync(path));
  assert.ok((await f.on.git.worktrees(f.root)).has(path));
  assert.deepEqual([...f.paseo.writes, ...f.orca.writes], []);
};

export function addSubmodule(f: Fixture, tagged = false) {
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

// The owner keeps it from another device.
export function mark(f: Fixture, id: string) {
  const store = openKept(join(f.tmp, "db.sqlite"));
  store.keep({ id, root: f.root });
  store.close();
}

// Worktrees with recent activity, whose tasks and pull requests the test chooses.
export function owned(t: TestContext, on = inMemory) {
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

export const paths = (worktrees: Worktree[]) =>
  worktrees.map((w) => w.id).sort();
