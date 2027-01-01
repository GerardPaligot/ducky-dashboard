// An invented Ducky with a long history: six projects, 180 agents, 90 worktrees, and 130
// workflows of which 120 are over. It can have more projects, with lists only. The
// measurement of a refresh and the size test use it.
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createOrca } from "../services/orca/server.ts";
import { hub } from "../services/github/hub.fixture.ts";
import { assignment } from "../shared/schema/launch.ts";
import { type BranchName } from "../shared/schema/branches.ts";
import { design } from "../shared/schema/designs.ts";
import { localReport } from "../shared/schema/reports.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { run as runRecord } from "../shared/schema/workflows.ts";
import { withServices } from "../shared/services.ts";
import { type Author } from "./repositories.fixture.ts";
import { type Read } from "./sources/run.ts";
import { openStores } from "./storage/index.ts";

const projectCount = 6;
const worktreesEach = 15;
const openRuns = 10;
// How many workflows are over in the usual world. Twice as many with `history` 2.
const finishedRuns = 120;

const text = (length: number) =>
  "An invented sentence about the work. "
    .repeat(Math.ceil(length / 37))
    .slice(0, length)
    .trim();

const at = (minute: number) =>
  new Date(Date.UTC(2026, 0, 1) + minute * 60_000).toISOString();

const gid = (finished: boolean, n: number) =>
  String((finished ? 1000 : 100) + n);

// The tasks of the last project are in a list of the other service.
const listed = projectCount - 1;

function record<T>(schema: { parse(value: unknown): T }, value: unknown) {
  return JSON.stringify(schema.parse(JSON.parse(JSON.stringify(value))));
}

export function historyWorld(
  folder: string,
  author: Author,
  { history = 1, projects: count = projectCount } = {},
) {
  const root = realpathSync(folder);
  const dbPath = join(root, "db.sqlite");
  const stores = openStores(dbPath);
  const projects: { id: string; root: string; repository: string }[] = [];
  const worktrees: object[] = [];
  const chats: object[] = [];
  // The agents of each project, and the launch whose branch each one is on.
  const agents: { id: string; launch: string }[][] = [];

  for (let p = 0; p < count; p++) {
    const path = join(root, "app" + p);
    const repository = `example/app${p}`;
    author.init(path);
    writeFileSync(join(path, "README.md"), "Invented\n");
    author.add(path);
    const head = author.commit(path);
    author.setOrigin(path, `https://github.com/${repository}.git`);
    author.setRef(path, "refs/remotes/origin/main", head);
    author.setDefault(path, "main");
    const id = randomUUID();
    const tasks =
      p === listed
        ? { tracker: "asana", kind: "project", id: "7" }
        : { tracker: "github" };
    const project = {
      ...{ id, sourceId: path, workspaceId: path, workspaceName: "Main" },
      ...{ name: "App " + p, repository, tasks },
    } as Parameters<typeof withServices>[0];
    stores.projects.enable(path);
    stores.projects.save({ id, ...withServices(project) } as DuckyProject);
    projects.push({ id, root: path, repository });
    const row = {
      ...{ hostId: "local", workspaceKind: "git" },
      ...{ repoId: "r" + p, repo: "app" + p },
    };
    worktrees.push({ ...row, path, isMainWorktree: true, agents: [] });
    // A project after the sixth has lists, but no worktree, workflow or agent.
    if (p >= projectCount) continue;
    agents.push([]);
    mkdirSync(join(root, "trees"), { recursive: true });
    for (let w = 0; w < worktreesEach; w++) {
      const launch = randomUUID();
      const tree = join(root, "trees", `t${p}-${w}`);
      author.addWorktree(path, tree, {
        create: "ducky/" + launch,
        from: "origin/main",
      });
      // A third is clean, a third has a commit that was pushed, and a third has a
      // change that is not committed.
      if (w % 3 > 0) writeFileSync(join(tree, "x.txt"), "x");
      if (w % 3 === 1) {
        author.add(tree);
        const pushed = author.commit(tree);
        author.setRef(tree, `refs/remotes/origin/ducky/${launch}`, pushed);
      }
      const here = [0, 1].map((k) => {
        const session = randomUUID();
        chats.push({ orcaSessionId: session, kind: "chat" });
        agents[p].push({ id: session, launch: k ? randomUUID() : launch });
        return {
          ...{ paneKey: "pane:" + session, orcaSessionId: session },
          state: w === worktreesEach - 1 ? "working" : "done",
          ...{ agentType: "claude", conversationName: "Agent " + p + "." + w },
          updatedAt: Date.now() - 3_600_000 - w * 60_000,
          activity: { unread: false },
        };
      });
      worktrees.push({
        ...row,
        path: tree,
        branch: "refs/heads/ducky/" + launch,
        agents: here,
      });
    }
  }

  const db = new DatabaseSync(dbPath);
  db.exec("BEGIN");
  const addLaunch = db.prepare("INSERT INTO assignments VALUES (?,?,?,?)");
  const addRun = db.prepare("INSERT INTO workflowRuns VALUES (?,?)");
  const addReport = db.prepare("INSERT INTO localReports VALUES (?,?,?,?)");
  const addDesign = db.prepare("INSERT INTO designs VALUES (?,?)");
  const free = agents.map((list) => [...list]);
  // Each finished start has a branch with another name on the code service.
  const named: BranchName[] = [];
  const total = openRuns + finishedRuns * history;
  for (let r = 0; r < total; r++) {
    const over = r >= openRuns;
    const p = over ? (r - openRuns) % projectCount : r % projectCount;
    const project = projects[p];
    const nth = over
      ? Math.floor((r - openRuns) / projectCount)
      : Math.floor(r / projectCount);
    const taskId =
      p === listed
        ? gid(over, nth)
        : `${project.repository}#${(over ? 1001 : 1) + nth}`;
    // Only the finished workflows of the usual world have an agent that its tool lists,
    // so a longer history keeps the same agents.
    const first =
      over && r - openRuns >= finishedRuns ? undefined : free[p].shift();
    const runId = first?.launch ?? randomUUID();
    const designed = over && (r - openRuns) % 4 === 0;
    const step = (profile: string) => ({
      ...{ requestId: randomUUID(), orchestrator: "orca", taskId },
      ...{ projectId: project.id, profile, provider: "claude" },
      ...{ instructions: "", prompt: text(6000) },
    });
    const repeated = (profile: string) => {
      const { requestId: _, ...rest } = step(profile);
      return rest;
    };
    const reviewers = ["reviewer", "security-reviewer", "tester"].map(step);
    const fix = step("findings-fixer");
    const launches = [
      ["auto", runId],
      ...reviewers.map((s) => [s.profile, s.requestId]),
      [fix.profile, fix.requestId],
      ["final-checker", randomUUID()],
      ["final-checker", randomUUID()],
      [designed ? "architect" : "auto", randomUUID()],
      ["auto", randomUUID()],
    ];
    const number = over ? 3000 + r : 200 + r;
    const url = `https://github.com/${project.repository}/pull/${number}`;
    const checks = [launches[5][1], launches[6][1]].map((requestId) => ({
      ...{ requestId, head: "a".repeat(40), base: "main", at: at(r) },
      answer: {
        ...{ kind: "merge", at: at(r), reason: text(500) },
        decisions: Array.from({ length: 4 }, () => text(200)),
      },
      events: [{ kind: "merged", at: at(r), by: "ducky" }],
    }));
    if (over)
      named.push({
        ...{ launch: runId, sourceId: project.root, local: "ducky/" + runId },
        ...{ repository: project.repository, remote: "feature/task-" + r },
        ...{ refused: [], pulls: [number], at: at(r) },
      });
    addRun.run(
      runId,
      record(runRecord, {
        ...{ id: runId, projectId: project.id, taskId, title: "Task " + r },
        ...{ createdAt: at(r), talks: true },
        next: {
          open: { requestId: launches[7][1], prompt: text(3000) },
          ...{ review: reviewers, fix },
          final: {
            check: repeated("final-checker"),
            author: repeated("final-fixer"),
          },
          conflicts: {
            ...repeated("conflict-fixer"),
            requestIds: [randomUUID(), randomUUID(), randomUUID()],
          },
        },
        pull: { number, url },
        ...(over
          ? {
              state: { kind: "ready", at: at(r) },
              ...{ result: {}, checks, dismissed: true },
              reviews: Object.fromEntries(
                reviewers.map((s) => [s.requestId, { end: "done", at: at(r) }]),
              ),
            }
          : { state: { kind: "waiting", step: "review" } }),
      }),
    );
    for (const [i, [profile, requestId]] of launches.entries()) {
      const agentId = i === 0 && first ? first.id : randomUUID();
      addLaunch.run(
        ...[requestId, project.id, "d"],
        record(assignment, {
          ...{ requestId, orchestrator: "orca", projectId: project.id },
          ...{ taskId, profile, provider: "claude", model: "opus" },
          ...{ reasoning: "high", status: "started", createdAt: at(r) },
          ...{ askedAt: at(r), agentId, planned: true, account: "acc-1" },
          ...{ botId: randomUUID(), instructions: "abcdef012345" },
          ...{ readyAt: at(r), ended: over },
          ...(i > 0 && {
            ...{ prNumber: number, revision: "a".repeat(40), workflow: runId },
          }),
        }),
      );
      if (i > 0 && i < 6)
        addReport.run(
          ...[requestId, runId, "d"],
          record(localReport, {
            ...{ id: requestId, runId, profile, at: at(r) },
            ...{ commit: "a".repeat(40), state: "checked", findings: 2 },
          }),
        );
    }
    if (!designed) continue;
    const designer = launches[7][1];
    const { requestId: _, ...build } = step("auto");
    addDesign.run(
      designer,
      record(design, {
        ...{ id: designer, projectId: project.id, taskId, title: "Task " + r },
        ...{ path: "specs/task.md", createdAt: at(r), bots: [] },
        build: { ...build, requestId: runId },
        end: {
          ...{ kind: "approved", at: at(r), text: text(2000) },
          version: "a".repeat(64),
        },
      }),
    );
  }
  db.exec("COMMIT");
  db.close();
  for (const name of named) stores.branches.save(name);
  stores.close();

  // The agent tool of this world, which says what it is asked.
  const tool = (ask: (args: string[]) => Promise<void> = async () => {}) =>
    createOrca(
      async (args) => {
        await ask(args);
        return args[1] === "ps"
          ? { truncated: false, worktrees }
          : { truncated: false, agents: chats };
      },
      join(root, "no-settings"),
    );
  return { root, dbPath, projects, tool };
}

// The commands of the two task services, which answer for this world.
export function historyReads(history = 1, count = projectCount): Read {
  const github = hub();
  for (let p = 0; p < count; p++) github.add("example/app" + p, 12, 30);
  const each = Math.ceil((finishedRuns * history) / projectCount);
  const task = (id: string) => ({
    ...{ gid: id, name: "Task " + id, completed: Number(id) >= 1000 },
    permalink_url: "https://app.asana.com/0/7/" + id,
    ...{ html_notes: "<body>Invented</body>", workspace: { gid: "1" } },
    ...{ projects: [{ gid: "7", name: "List" }], assignee: { gid: "9" } },
    modified_at: at(0),
    ...{ dependencies: [], dependents: [], subtasks: [], num_subtasks: 0 },
  });
  const known = new Set([
    ...Array.from({ length: openRuns }, (_, i) => gid(false, i)),
    ...Array.from({ length: each }, (_, i) => gid(true, i)),
  ]);
  return async (command, args, heard) => {
    if (command === "gh") return github.run(command, args, heard);
    const [what, how] = args;
    const of = (flag: string) => args[args.indexOf(flag) + 1];
    if (what === "workspaces") return { data: [{ gid: "1", name: "Team" }] };
    if (what === "users") return { data: { gid: "9" } };
    if (what === "stories") return { data: [{ created_by: { gid: "9" } }] };
    if (what === "projects")
      return { data: { gid: "7", name: "List", workspace: { gid: "1" } } };
    if (how === "list")
      return {
        data: Array.from({ length: openRuns }, (_, i) => task(gid(false, i))),
      };
    const id = of("--task");
    if (known.has(id))
      return { data: { ...task(id), created_by: { gid: "9" } } };
    throw Object.assign(Error("private"), {
      stderr: "Asana API returned HTTP 404",
    });
  };
}
