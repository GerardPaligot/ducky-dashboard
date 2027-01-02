import { newDatabase } from "../testing/database.ts";
import { branchesAnswer } from "../services/github/github.fixture.ts";
import { folder } from "../testing/folder.ts";
import { asPage, paseoProviders } from "./fixture.ts";
import { link } from "./prepared.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { fakeServices, usualTools, singlyOf } from "./services.fixture.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { launchPrompt } from "../shared/launch.ts";
import { type Thread } from "../shared/findings.ts";
import { type Commenter } from "../shared/schema/comments.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { createOrca } from "../services/orca/server.ts";
import { createPaseo } from "../services/paseo/server.ts";
import { openPage } from "./page.fixture.ts";
import { createFindings } from "../services/github/findings.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";
import { type Outcome } from "../services/github/outcomes.ts";
import { withServices } from "../shared/services.ts";

process.env.PASEO_HOME = folder("paseo-home");
delete process.env.PASEO_HOST;

const url = "https://github.com/example/app.git";

type Row = { id?: string; orcaSessionId?: string };

// A checkout with a worktree on the branch of a pull request, that both tools know.
export function fixture(followed?: string, pushed = false) {
  const tmp = folder("worktrees");
  const root = followed ?? join(tmp, "app");
  const tree = join(tmp, "topic");
  const hidden = join(tmp, "hidden");
  mkdirSync(hidden);
  if (followed) memory.setOrigin(root, url);
  else memory.init(root, url);
  memory.setRef(root, "refs/remotes/origin/main", memory.commit(root, "Start"));
  memory.setDefault(root, "main");
  memory.addWorktree(root, tree, { create: "topic" });
  const commit = () => memory.commit(tree);
  const head = commit();
  // The branch of the worktree is on GitHub.
  if (pushed) memory.setRef(root, "refs/remotes/origin/topic", head);
  const pr: PR = {
    number: 7,
    title: "Topic",
    url: "https://github.com/example/app/pull/7",
    branch: "topic",
    baseRefName: "main",
    headRefOid: head,
    isCrossRepository: false,
    ci: "failed",
    review: "changes",
    taskIds: ["42"],
  };
  const state = {
    dbPath: newDatabase(join(tmp, "db.sqlite")),
    paseoDown: false,
    orcaDown: false,
    // A tool can take a moment to list the agent it started.
    lists: true,
    fails: false,
    // How Paseo fails to create a worktree.
    broken: undefined as Error | undefined,
    // Absent when gh cannot read it.
    commenter: {
      account: "sample-owner",
      audience: "private",
    } as Commenter | undefined,
    // Holds each start until it resolves.
    gate: undefined as Promise<void> | undefined,
    writes: [] as string[][],
    // The commands that rename an agent, and the tools that refuse them.
    renames: [] as string[][],
    nameless: [] as OrchestratorId[],
    // The open pull requests of a branch, as the service says them.
    branchPRs: async (_repository: string, branch: string): Promise<string[]> =>
      [pr, ...state.otherPRs].flatMap((p) =>
        p.branch === branch ? [p.url] : [],
      ),
    // The pull requests of every branch and number. Absent when gh cannot tell.
    outcomes: [] as Outcome[] | undefined,
    tasks: [
      { id: "42", title: "Task", url: "" },
      { id: "43", title: "Other", url: "" },
    ] as Task[],
    // Whether nobody can read one task alone.
    detailDown: false,
    // What a read of one task alone says, beyond the list.
    detail: {} as Partial<Task>,
    // The pull requests of the lists, beside the one of the worktree.
    otherPRs: [] as PR[],
    // The tasks that are completed, and the error of the pull request lists.
    completed: [] as string[],
    listError: undefined as string | undefined,
    // The threads that a robot started. Absent when gh cannot read them.
    threads: [] as Thread[] | undefined,
    threadReads: 0,
    // What the last read asked for.
    wanted: [] as (string | number)[],
    // The branches that the last read of each view asked for.
    // The page of a project and the work behind it read at the same moment, in any order, so
    // `projects` keeps each read.
    asked: { projects: [] as string[][], overview: [] as string[] },
  };
  // What GitHub has: the open pull requests of each branch, and the commits.
  const github = {
    down: false,
    pulls: [] as {
      number: number;
      isCrossRepository: boolean;
      branch: string;
    }[],
    commits: new Set<string>(),
    calls: [] as string[][],
    async run(command: string, args: string[]) {
      github.calls.push([command, ...args]);
      if (github.down) throw Error("secret");
      return branchesAnswer(
        args,
        (branch) =>
          github.pulls
            .filter((p) => p.branch === branch)
            .map(({ branch: _, ...pull }) => ({
              ...pull,
              url: "https://github.com/example/app/pull/" + pull.number,
            })),
        (oid) => github.commits.has(oid),
      );
    },
  };
  const rename = (tool: OrchestratorId, args: string[]) => {
    state.renames.push(args);
    if (state.nameless.includes(tool)) throw Error("secret");
    return args.find((a) => a.startsWith("--name="))!.slice("--name=".length);
  };
  const start = async (args: string[], list: (id: string) => void) => {
    state.writes.push(args);
    const id = "new-" + state.writes.length;
    await (state.gate ?? new Promise((resolve) => setTimeout(resolve, 20)));
    if (state.lists) list(id);
    if (state.fails) throw Error("timed out");
    return id;
  };

  const paseoAgent = (id: string, extra: object = {}) => ({
    id,
    name: "Paseo " + id,
    provider: "codex",
    status: "idle",
    workspaceId: "tree",
    updatedAt: "2026-01-01",
    cwd: tree,
    ...extra,
  });
  const paseo = {
    agents: [] as object[],
    projects: [
      { projectId: "app", name: "App", kind: "git", path: root },
      { projectId: "hidden", name: "Hidden", kind: "git", path: hidden },
    ],
    workspaces: [
      { workspaceId: "base", name: "Base", project: "App", cwd: root },
      { workspaceId: "tree", name: "Topic", project: "App", cwd: tree },
      { workspaceId: "far", name: "Far", project: "Hidden", cwd: hidden },
    ],
    async run(args: string[]) {
      if (state.paseoDown) throw Error("secret");
      if (args[0] === "provider") return paseoProviders(args);
      if (args[0] === "project") return paseo.projects;
      if (args[0] === "workspace" && args[1] === "ls") return paseo.workspaces;
      if (args[0] === "daemon") throw Error();
      if (args[0] === "ls") return paseo.agents;
      if (args[0] === "workspace") {
        if (state.broken) throw state.broken;
        state.writes.push(args);
        return {
          workspaceId: "created",
          project: "App",
          name: "Created",
          background: false,
          isolation: "worktree",
          cwd: join(tmp, "created"),
        };
      }
      if (args[0] === "send") {
        await start(args, () => {});
        return { agentId: args.at(-2), status: "sent" };
      }
      if (args[0] === "agent") {
        const agentId = args.at(-1)!;
        const name = rename("paseo", args);
        const listed = paseo.agents.find((a) => (a as Row).id === agentId);
        Object.assign(listed ?? {}, { name });
        return { agentId, name };
      }
      const workspaceId = args[args.indexOf("--workspace") + 1];
      const label = args[args.indexOf("--label") + 1].split("=");
      const agentId = await start(args, (id) =>
        paseo.agents.push(
          paseoAgent(id, {
            name: args[args.indexOf("--title") + 1],
            status: "running",
            workspaceId,
            cwd:
              paseo.workspaces.find((w) => w.workspaceId === workspaceId)
                ?.cwd ?? tree,
            labels: Object.fromEntries([label]),
          }),
        ),
      );
      return { agentId, workspaceId };
    },
  };

  const kinds = new Map<string, string>();
  const orcaAgent = (id: string, working = false) => {
    kinds.set(id, "chat");
    return {
      paneKey: "pane:" + id,
      orcaSessionId: id,
      state: working ? "working" : "done",
      agentType: "codex",
      conversationName: "Orca " + id,
      updatedAt: 1_700_000_000_000,
    };
  };
  const row = (path: string, extra: object = {}) => ({
    hostId: "local",
    workspaceKind: "git",
    repoId: "repo-1",
    repo: "app",
    path,
    agents: [] as object[],
    ...extra,
  });
  const orca = {
    accounts: [] as object[],
    active: null as string | null,
    // The account that Orca had active at each start.
    used: [] as (string | null)[],
    rows: [row(root, { isMainWorktree: true }), row(tree)],
    async run(args: string[]) {
      if (state.orcaDown) throw Error("secret");
      if (args[1] === "installed") return { agents: await usualTools() };
      if (args[0] === "account") {
        if (args[1] === "select") orca.active = args.at(-1)!;
        return { accounts: orca.accounts, activeAccountId: orca.active };
      }
      if (args[0] === "chat") {
        const name = rename("orca", args);
        const id = args.find((a) => a.startsWith("--session="))!.slice(10);
        const listed = orca.rows
          .flatMap((r) => r.agents)
          .find((a) => (a as Row).orcaSessionId === id);
        Object.assign(listed ?? {}, { conversationName: name });
        return { name, applied: true };
      }
      if (args[1] === "ps") return { truncated: false, worktrees: orca.rows };
      if (args[0] === "agent" && args[1] === "list")
        return {
          truncated: false,
          agents: [...kinds].map(([orcaSessionId, kind]) => ({
            orcaSessionId,
            kind,
          })),
        };
      // No agent here wrote anything. Without this, a read would start an agent.
      if (args[0] === "agent" && args[1] === "read")
        return { kind: "structured", limited: false, entries: [] };
      if (args[1] === "send") {
        await start(args, () => {});
        return { status: "accepted" };
      }
      orca.used.push(orca.active);
      const place = args[args.indexOf("--worktree") + 1];
      const row = orca.rows.find((r) => "path:" + r.path === place);
      const sessionId = await start(args, (id) =>
        (row ?? orca.rows[1]).agents.push(orcaAgent(id, true)),
      );
      const launch = {
        worktreeId: "repo-1::" + tree,
        outcome: { kind: "structured", sessionId },
      };
      return args[0] === "worktree" ? { launch } : launch;
    },
  };
  return {
    root,
    tree,
    commit,
    pr,
    state,
    github,
    paseo,
    paseoAgent,
    orca,
    orcaAgent,
  };
}

export type Fixture = ReturnType<typeof fixture>;

export async function serve(t: TestContext, f: Fixture, publicOrigin?: string) {
  const sources = () =>
    structuredClone({
      tasks: f.state.tasks.map((t) => ({
        ...t,
        completed: f.state.completed.includes(t.id),
      })),
      prs: [f.pr, ...f.state.otherPRs],
      errors: { github: f.state.listError },
    });
  const { csrf, local, remote, observe } = openPage(
    {
      ...fakeServices,
      dbPath: f.state.dbPath,
      orchestrators: [createPaseo(f.paseo.run), createOrca(f.orca.run)],
      readOpenPR: async (_, number) =>
        number === f.pr.number ? structuredClone(f.pr) : undefined,
      readAssignedPR: async (_, number) =>
        structuredClone(
          [f.pr, ...f.state.otherPRs].find((pr) => pr.number === number),
        ),
      readTaskDetail: async (id) => {
        if (f.state.detailDown) throw Error("secret");
        const known = f.state.tasks.find((task) => task.id === id);
        return {
          ...{ id, title: known?.title ?? "Task", url: "" },
          ...f.state.detail,
        };
      },
      readTaskPRs: async () => ({
        prs: [structuredClone(f.pr)],
        partial: false,
      }),
      checkTasks: async ({ tasks }) => (tasks.id ? { name: "Input" } : {}),
      searchTasks: async () => [],
      readProjectSources: async (_source, _repository, _ids, hints) => {
        f.state.asked.projects.push(hints?.branches ?? []);
        return sources();
      },
      readAtWork: singlyOf(sources).readAtWork,
      readSources: async (_ids, hints) => {
        f.state.asked.overview = hints?.branches ?? [];
        return sources();
      },
      // The overview has everything here.
      lastListed: () => ({ prs: [], tasks: [], unread: false }),
      readOutcomes: (_repository, wanted) => {
        f.state.wanted = wanted;
        const { outcomes } = f.state;
        return new Map(
          wanted.map((item) => [
            item,
            outcomes
              ? Promise.resolve(outcomes)
              : Promise.reject(Error("secret")),
          ]),
        );
      },
      readBranchPRs: (repository, branch) =>
        f.state.branchPRs(repository, branch),
      ...createFindings(async (repository, number) => {
        assert.deepEqual([repository, number], ["example/app", f.pr.number]);
        f.state.threadReads++;
        if (!f.state.threads) throw Error("secret");
        return structuredClone({
          head: f.pr.headRefOid!,
          threads: f.state.threads,
        });
      }),
      readCommenter: async (repository) => {
        assert.equal(repository, "example/app");
        if (!f.state.commenter) throw Error("secret");
        return f.state.commenter;
      },
      readBranch: sourcesOf(f.github.run).readBranch,
    },
    publicOrigin,
  );
  const server = local.listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const origin = "http://127.0.0.1:" + address.port;
  const read = (route: string) => fetch(origin + "/api/" + route);
  const get = (route: string) => read(route).then(asPage);
  await get("snapshot");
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
  const bind = async (workspaceId: string, id: string): Promise<string> => {
    const { body } = await post("projects", {
      sourceId: f.root,
      workspaceId,
      tasks: { tracker: "asana", kind: "project", id },
    });
    return body.project.id;
  };
  const [{ id: projectId }] = link(f.state.dbPath, [
    withServices({
      name: "Input",
      repository: "example/app",
      sourceId: f.root,
      workspaceId: f.tree,
      workspaceName: "Topic",
      tasks: { tracker: "asana", kind: "project", id: "7" },
    }),
  ]);
  const project = (id = projectId): Promise<Snapshot> => get("projects/" + id);
  const offer = (tool: OrchestratorId, id = projectId) =>
    get(`projects/${id}/worktree?pr=7&orchestrator=${tool}`);
  const request = async (extra: Partial<LaunchRequest> = {}) => {
    const value: LaunchRequest = {
      requestId: crypto.randomUUID(),
      orchestrator: "paseo",
      projectId,
      taskId: "42",
      provider: "codex",
      profile: "reviewer",
      instructions: "",
      prNumber: 7,
      revision: f.pr.headRefOid,
      worktreeId: f.tree,
      ...extra,
    };
    return {
      ...value,
      prompt: launchPrompt(value, await project(value.projectId)),
    };
  };
  const launch = (value: unknown) => post("launch", value);
  return {
    get,
    post,
    ...{ csrf, remote },
    observe,
    read,
    bind,
    projectId,
    project,
    offer,
    request,
    launch,
  };
}
