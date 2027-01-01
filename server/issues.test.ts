import "../testing/setup.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { openPages, pagesOf } from "./whole-page.fixture.ts";
import { folder } from "../testing/folder.ts";
import { newDatabase } from "../testing/database.ts";
import { memory } from "./repositories.fixture.ts";
import { checkout, paseoProviders } from "./fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { enable } from "./prepared.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { globalPrompt, launchPrompt } from "../shared/launch.ts";
import { type Activity } from "../shared/schema/activity.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { type Task, type TaskSource } from "../shared/schema/tasks.ts";
import { createPaseo } from "../services/paseo/server.ts";
import { createDucky } from "./server.ts";
import {
  githubAnswer,
  questionOf,
  repositoryOf,
} from "../services/github/github.fixture.ts";
import { withoutCommit } from "../services/github/health.fixture.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";

process.env.PASEO_HOME = folder("paseo-home");

// GitHub, Asana and Paseo as Ducky sees them. The source code is the real one.
const said = (stderr: string) => Object.assign(Error("private"), { stderr });

const issue = (repository: string, number: number, more: object = {}) => ({
  number,
  title: `Issue ${number} of ${repository}`,
  url: `https://github.com/${repository}/issues/${number}`,
  state: "OPEN",
  author: { login: "Owner", is_bot: false, name: "" },
  assignees: [],
  parent: null,
  milestone: null,
  closedByPullRequestsReferences: [],
  ...more,
});

const pull = (repository: string, number: number, more: object = {}) => ({
  number,
  title: `Pull ${number} of ${repository}`,
  url: `https://github.com/${repository}/pull/${number}`,
  headRefName: "topic-" + number,
  headRefOid: "a".repeat(40),
  baseRefName: "main",
  body: "",
  isCrossRepository: false,
  statusCheckRollup: [],
  closingIssuesReferences: [],
  state: "OPEN",
  ...more,
});

type Row = { number: number; state: string };

async function world(t: TestContext) {
  const tmp = folder("issues");
  const repository = (name: string) => {
    const path = join(tmp, name);
    memory.init(path, `git@github.com:Example/${name}.git`);
    memory.setDefault(path, "main");
    return { projectId: name.toLowerCase(), kind: "git", path, name };
  };
  const projects = [
    { projectId: "android", kind: "git", path: checkout, name: "Android" },
    repository("Notes"),
    repository("Tools"),
  ];
  const [, notes, tools] = projects;
  const workspaces = projects.map((p) => ({
    workspaceId: p.projectId + "-base",
    project: p.name,
    name: "Base",
    cwd: p.path,
  }));
  const github: Record<
    string,
    {
      issues: Row[];
      prs: Row[];
      problem?: string;
      issuesOff?: boolean;
      // The closed issues that the search of GitHub does not have yet.
      late?: number[];
      // What GitHub says when one issue is read alone.
      viewProblem?: string;
    }
  > = {
    "example/android": { issues: [], prs: [] },
    "example/notes": { issues: [], prs: [] },
    "example/tools": { issues: [], prs: [] },
  };
  const state = {
    asana: true,
    // What Asana says when one task is read alone.
    alone: {} as Record<string, object>,
  };
  const agents: Record<string, unknown>[] = [];
  const creates: string[] = [];
  const runs: string[][] = [];
  const reads: string[][] = [];
  const sources = sourcesOf(async (command, args) => {
    const option = (name: string) => args[args.indexOf(name) + 1];
    if (command !== "gh") {
      if (!state.asana) throw Error("private");
      if (args[0] === "projects")
        return { data: { gid: "7", name: "Board", workspace: { gid: "1" } } };
      if (args[0] === "users") return { data: { gid: "9" } };
      const single = args[1] === "get" && state.alone[option("--task")];
      if (single) return { data: single };
      return {
        data: args.includes("workspaces")
          ? [{ gid: "1", name: "example" }]
          : [
              {
                gid: "42",
                name: "Asana work",
                assignee: { gid: "9" },
                projects: [{ gid: "7", name: "Board" }],
                permalink_url: "https://app.asana.com/0/7/42",
              },
            ],
      };
    }
    reads.push(args);
    const [kind, verb] = args;
    if (kind === "api" && verb === "user") return { login: "owner" };
    const name = kind === "api" ? repositoryOf(args) : option("--repo");
    const repo = github[name.toLowerCase()];
    if (!repo) throw said("GraphQL: Could not resolve to a Repository");
    const question = questionOf(args);
    if (repo.problem && /^Issues?$/.test(question ?? ""))
      throw said(repo.problem);
    const alone = question === "Origin" || question === "Issue";
    if (alone && repo.viewProblem) throw said(repo.viewProblem);
    if (question)
      return (
        withoutCommit(args) ??
        githubAnswer(args, {
          pulls: repo.prs,
          issues: repo.issues.filter(
            (r) =>
              alone || !(r.state === "CLOSED" && repo.late?.includes(r.number)),
          ),
          issuesOff: repo.issuesOff,
        })
      );
    const rows = kind === "issue" ? repo.issues : repo.prs;
    if (verb === "view") {
      const row = rows.find((r) => String(r.number) === args[2]);
      if (row) return row;
      throw said("GraphQL: Could not resolve to an issue or pull request");
    }
    // The open pull requests of a branch.
    return [];
  });
  const dbPath = newDatabase(join(tmp, "ducky.sqlite"));
  const { local, observe } = createDucky({
    ...fakeServices,
    dbPath,
    ...sources,
    orchestrators: [
      createPaseo(async (args) => {
        const option = (name: string) => args[args.indexOf(name) + 1];
        if (args[0] === "provider") return paseoProviders(args);
        if (args[0] === "project") return projects;
        if (args[0] === "daemon") return { serverId: "fixture" };
        if (args[0] === "ls") return agents;
        if (args[0] === "workspace" && args[1] === "ls") return workspaces;
        if (args[0] === "workspace") {
          const id = option("--project");
          creates.push(id);
          const created = {
            workspaceId: `${id}-new-${creates.length}`,
            project: projects.find((p) => p.projectId === id)!.name,
            name: "Worktree",
            background: false,
            isolation: "worktree",
            cwd: join(tmp, "created-" + creates.length),
          };
          workspaces.push(created);
          return created;
        }
        runs.push(args);
        const id = "agent-" + runs.length;
        const workspaceId = option("--workspace");
        agents.push({
          id,
          name: "Working",
          provider: "codex",
          status: "running",
          workspaceId,
          updatedAt: new Date().toISOString(),
          cwd: workspaces.find((w) => w.workspaceId === workspaceId)!.cwd,
          labels: Object.fromEntries(
            args
              .filter((_, i) => args[i - 1] === "--label")
              .map((label) => label.split("=")),
          ),
        });
        return { agentId: id, workspaceId };
      }),
    ],
  });
  local.listen(0, "127.0.0.1");
  t.after(() => local.close());
  await once(local, "listening");
  const address = local.address();
  assert.ok(address && typeof address === "object");
  const base = "http://127.0.0.1:" + address.port;
  const get = (route: string) => fetch(base + "/api/" + route);
  const snapshot: (route?: string) => Promise<Snapshot> = pagesOf(base, dbPath);
  const { csrf } = await snapshot();
  const post = async (route: string, body: unknown) => {
    const reply = await fetch(base + "/api/" + route, {
      method: "POST",
      headers: {
        origin: base,
        "content-type": "application/json",
        "x-ducky-token": csrf!,
      },
      body: JSON.stringify(body),
    });
    return { status: reply.status, body: await reply.json() };
  };
  enable(dbPath, ...projects.map((p) => p.path));
  const link = (path: string, tasks: TaskSource = { tracker: "github" }) =>
    post("projects", {
      sourceId: path,
      workspaceId: path,
      tasks,
    });
  const run = (taskId: string, sourceId?: string) => {
    const request: GlobalRequest = {
      requestId: crypto.randomUUID(),
      orchestrator: "paseo",
      provider: "codex",
      profile: "auto",
      taskId,
      instructions: "",
    };
    return post("action", {
      ...request,
      type: "start",
      sourceId,
      prompt: globalPrompt(request),
    });
  };
  return {
    github,
    state,
    creates,
    runs,
    reads,
    notes,
    tools,
    get,
    snapshot,
    post,
    link,
    run,
    observe,
    arrived: sources.arrived,
    settleMerge: sources.settleMerge,
    agents,
  };
}

const every = "42 notes#12 notes#13 notes#14 notes#9 tools#12"
  .split(" ")
  .map((id) => (id === "42" ? id : "example/" + id));
const mine = (tasks: Task[]) =>
  tasks.filter((t) => !t.linkedOnly).map((t) => t.id);

test("A repository is linked only when its issues can be read", async (t) => {
  const f = await world(t);
  const notes = f.github["example/notes"];
  notes.problem = "the 'EXAMPLE/NOTES' repository has disabled issues";
  const off = await f.link(f.notes.path);
  assert.equal(off.status, 409);
  assert.equal(
    off.body.error,
    "Turn on Issues for this repository on GitHub, then try again.",
  );
  notes.problem = "GraphQL: Could not resolve to a Repository";
  const hidden = await f.link(f.notes.path);
  assert.equal(hidden.status, 502);
  assert.match(hidden.body.error, /cannot read this repository's issues/);
  assert.doesNotMatch(hidden.body.error, /GraphQL|Asana/);
  // GitHub answers for the new name of a renamed repository.
  notes.problem = undefined;
  notes.issues = [issue("example/renamed", 1)];
  assert.equal((await f.link(f.notes.path)).status, 502);
  assert.deepEqual((await f.snapshot()).projects, []);

  notes.issues = [];
  const linked = await f.link(f.notes.path);
  assert.equal(linked.status, 200);
  assert.equal(linked.body.project.name, "Notes");
  assert.deepEqual(linked.body.project.tasks, { tracker: "github" });
  assert.deepEqual(await f.link(f.notes.path), linked);
  const conflict = await f.post("projects", {
    sourceId: f.notes.path,
    workspaceName: "Another",
    orchestrator: "paseo",
    tasks: { tracker: "github" },
  });
  assert.equal(conflict.status, 409);
  assert.doesNotMatch(conflict.body.error, /Asana/);
});

test("The overview joins the linked projects of both trackers, and one that fails hides only its own", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = await world(t);
  f.github["example/notes"].issues = [
    issue("Example/Notes", 12, {
      milestone: { dueOn: "2026-05-01T07:00:00Z" },
    }),
    issue("Example/Notes", 13, {
      author: { login: "stranger" },
      assignees: [{ login: "owner" }],
      parent: { url: "https://github.com/Example/Notes/issues/12" },
    }),
    issue("Example/Notes", 14, { author: { login: "stranger" } }),
    issue("Example/Notes", 9, { state: "CLOSED" }),
  ];
  f.github["example/tools"].issues = [issue("Example/Tools", 12)];
  const { project } = (await f.link(f.notes.path)).body;
  await f.link(f.tools.path);
  assert.deepEqual(
    (await f.snapshot()).tasks.map((x) => x.id).includes("42"),
    false,
  );
  await f.link(checkout, { tracker: "asana", kind: "project", id: "7" });
  const data = await f.snapshot();
  assert.deepEqual(data.errors, {});
  // The project pages also have the other issues of their repositories.
  assert.deepEqual(mine(data.tasks).sort(), every);
  const task = (id: string, rows = data.tasks) =>
    rows.find((row) => row.id === id);
  assert.equal(task("example/notes#12")?.due, "2026-05-01");
  assert.equal(task("example/notes#12")?.author, undefined);
  assert.equal(task("example/notes#13")?.author, "stranger");
  assert.equal(task("example/notes#13")?.parentId, "example/notes#12");

  // The project shows every issue, and who wrote it.
  const detail = await f.snapshot("projects/" + project.id);
  assert.deepEqual(
    detail.tasks.map((row) => [row.id, row.author, row.completed]),
    [
      ["example/notes#12", undefined, false],
      ["example/notes#13", "stranger", false],
      ["example/notes#14", "stranger", false],
      ["example/notes#9", undefined, true],
    ],
  );

  t.mock.timers.tick(400_000);
  f.state.asana = false;
  // The first refresh starts the read, and a second failure makes a notice.
  const later = async (address?: string) => {
    for (const _ of [1, 2]) {
      await f.snapshot(address);
      await f.arrived();
      t.mock.timers.tick(11_000);
    }
    return f.snapshot(address);
  };
  const withoutAsana = await later();
  assert.deepEqual(Object.keys(withoutAsana.errors), ["asana"]);
  // What was read before stays.
  assert.deepEqual(mine(withoutAsana.tasks).sort(), every);

  t.mock.timers.tick(400_000);
  f.state.asana = true;
  f.github["example/notes"].problem =
    "the 'EXAMPLE/NOTES' repository has disabled issues";
  const withoutNotes = await later();
  assert.deepEqual(withoutNotes.errors, {
    githubTasks: "Turn on Issues for Example/Notes on GitHub.",
  });
  assert.deepEqual(mine(withoutNotes.tasks).sort(), mine(data.tasks).sort());
  assert.deepEqual((await later("projects/" + project.id)).errors, {
    githubTasks: "Turn on Issues for Example/Notes on GitHub.",
  });
});

test("A pull request links to the issue it closes, in its own repository", async (t) => {
  const f = await world(t);
  for (const name of ["Notes", "Tools"]) {
    const repository = "Example/" + name;
    const url = `https://github.com/${repository}/`;
    f.github[repository.toLowerCase()] = {
      // Only one side of each link is recorded, so each must work alone.
      issues: [
        issue(repository, 1),
        issue(repository, 2, {
          author: { login: "stranger" },
          closedByPullRequestsReferences: [{ url: url + "pull/12" }],
        }),
        issue(repository, 3, { author: { login: "stranger" } }),
      ],
      prs: [
        pull(repository, 12, {
          body: "Asana: https://app.asana.com/0/7/42",
          closingIssuesReferences: [{ url: url + "issues/1" }],
        }),
        // A mention is not a link.
        pull(repository, 13, { body: `See ${url}issues/3` }),
      ],
    };
  }
  const { project } = (await f.link(f.notes.path)).body;
  await f.link(f.tools.path);
  const data = await f.snapshot();
  assert.deepEqual(
    data.prs.map((pr) => [new URL(pr.url).pathname, pr.taskIds]),
    [
      ["/Example/Notes/pull/12", ["42", "example/notes#1"]],
      ["/Example/Notes/pull/13", []],
      ["/Example/Tools/pull/12", ["42", "example/tools#1"]],
      ["/Example/Tools/pull/13", []],
    ],
  );

  // The project is the repository, so it holds its unlinked pull request too.
  const detail = await f.snapshot("projects/" + project.id);
  assert.deepEqual(
    detail.prs.map((pr) => new URL(pr.url).pathname),
    ["/Example/Notes/pull/12", "/Example/Notes/pull/13"],
  );
  for (const number of [1, 2]) {
    const id = encodeURIComponent("example/notes#" + number);
    const context = await (
      await f.get(`projects/${project.id}/tasks/${id}`)
    ).json();
    assert.deepEqual(
      context.prs.map((pr: PR) => pr.number),
      [12],
    );
  }
});

test("An agent that mentions an issue works on it only in a linked repository", async (t) => {
  const f = await world(t);
  f.github["example/android"].prs = [pull("example/android", 5)];
  const work = (id: string, name: string) => ({
    id,
    name,
    provider: "codex",
    status: "running",
    workspaceId: "android-base",
    updatedAt: new Date().toISOString(),
    cwd: checkout,
    labels: {},
  });
  f.agents.push(
    work("a", "PR #5 avoids https://github.com/else/library/issues/3"),
    work("b", "Fix https://github.com/example/notes/issues/7"),
  );
  const links = async () =>
    (await f.snapshot()).agents.map((a) => [a.taskId, a.prNumber]);
  assert.deepEqual(await links(), [
    [undefined, 5],
    [undefined, undefined],
  ]);
  await f.link(f.notes.path);
  assert.deepEqual(await links(), [
    [undefined, 5],
    ["example/notes#7", undefined],
  ]);
});

test("An issue opens and launches in its project", async (t) => {
  const f = await world(t);
  f.github["example/notes"].issues = [
    issue("Example/Notes", 12, { author: { login: "stranger" } }),
  ];
  const { project } = (await f.link(f.notes.path)).body;
  const route = "projects/" + project.id;
  const open = async (segment: string) => {
    const reply = await f.get(route + "/tasks/" + segment);
    return [reply.status, await reply.json()];
  };
  const [status, opened] = await open("example%2Fnotes%2312");
  assert.equal(status, 200);
  assert.equal(opened.task.id, "example/notes#12");
  assert.equal(opened.task.author, "stranger");
  for (const segment of ["example%2Ftools%2312", "%E0%A4%A", "..%2Fnotes%231"])
    assert.equal((await open(segment))[0], 404);

  const request: LaunchRequest = {
    requestId: crypto.randomUUID(),
    projectId: project.id,
    orchestrator: "paseo",
    provider: "codex",
    profile: "auto",
    taskId: "example/notes#12",
    instructions: "",
  };
  const prompt = launchPrompt(request, await f.snapshot(route));
  assert.match(
    prompt,
    /^Read GitHub issue https:\/\/github\.com\/example\/notes\/issues\/12 with gh\.$/m,
  );
  assert.match(prompt, /`Fixes #12`/);
  assert.doesNotMatch(prompt, /asana/i);
  const launched = await f.post("launch", { ...request, prompt });
  assert.equal(launched.body.assignment.status, "started");
  assert.deepEqual(f.creates, ["notes"]);
  const [args] = f.runs;
  assert.equal(args[args.indexOf("--title") + 1], "#12 · Write the code");
  assert.ok(args.includes("ducky=" + request.requestId));
  assert.ok(!args.some((arg) => arg.startsWith("asana=")));
  for (const page of ["snapshot", route]) {
    const data = await f.snapshot(page);
    assert.equal(data.agents[0].taskId, "example/notes#12");
    assert.ok(data.tasks.some((task) => task.id === "example/notes#12"));
  }
});

test("A run on an issue starts in the project of its repository, or not at all", async (t) => {
  const f = await world(t);
  f.github["example/notes"].issues = [issue("Example/Notes", 12)];
  f.github["example/tools"].issues = [issue("Example/Tools", 12)];
  const refused = await f.run("example/notes#12");
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, "Link this repository as a project first.");
  await f.link(f.tools.path);
  assert.equal((await f.run("example/notes#12")).status, 409);
  assert.deepEqual(f.creates, []);
  await f.link(f.notes.path);
  // The form showed the default account of another checkout.
  const moved = await f.run("example/notes#12", f.tools.path);
  assert.equal(moved.status, 409);
  assert.match(moved.body.error, /now belongs to another project/);
  assert.deepEqual(f.creates, []);
  assert.equal((await f.run("example/notes#12", f.notes.path)).status, 200);
  assert.deepEqual(f.creates, ["notes"]);
  const { agents } = await f.snapshot();
  assert.deepEqual(
    agents.map((agent) => agent.taskId),
    ["example/notes#12"],
  );
});

test("Linking a repository announces nothing, and its next issue is news", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = await world(t);
  const news = async () => {
    t.mock.timers.tick(400_000); // Longer than a list is kept.
    await openPages(f.snapshot);
    await f.observe();
    const { activity } = await f.snapshot();
    return (activity as Activity[]).map((a) => a.kind + " " + a.item).reverse();
  };
  const notes = f.github["example/notes"];
  notes.issues = [issue("Example/Notes", 1), issue("Example/Notes", 2)];
  assert.deepEqual(await news(), []);
  await f.link(f.notes.path);
  await f.link(f.tools.path);
  assert.deepEqual(await news(), []);
  notes.issues.push(
    issue("Example/Notes", 3),
    issue("Example/Notes", 4, { author: { login: "stranger" } }),
  );
  const first = ["task-added Task:example/notes#3"];
  assert.deepEqual(await news(), first);
  // The other repository had no issue at all until now.
  f.github["example/tools"].issues = [issue("Example/Tools", 1)];
  const both = [...first, "task-added Task:example/tools#1"];
  assert.deepEqual(await news(), both);
  assert.deepEqual(await news(), both);
});

test("An issue says what blocks it, also in another repository", async (t) => {
  const f = await world(t);
  const node = (repository: string, number: number, state = "OPEN") => {
    const { title, url } = issue(repository, number);
    return { id: "node", number, title, url, state };
  };
  const none = { nodes: [], totalCount: 0 };
  f.github["example/notes"].issues = [
    issue("Example/Notes", 1, {
      blockedBy: {
        nodes: [
          node("Example/Tools", 7),
          node("Example/Notes", 2, "CLOSED"),
          // What gh returns for an issue that this account cannot see.
          { id: "", number: 0, title: "", url: "", state: "" },
        ],
        totalCount: 3,
      },
      blocking: none,
    }),
    issue("Example/Notes", 3, {
      blockedBy: none,
      blocking: { nodes: [node("Example/Notes", 1)], totalCount: 1 },
    }),
    issue("Example/Notes", 4),
  ];
  await f.link(f.notes.path);
  const { tasks } = await f.snapshot();
  const relations = (number: number) =>
    tasks.find((x) => x.id === "example/notes#" + number)?.relations;
  assert.deepEqual(
    relations(1)?.blockedBy.tasks.map((x) => [x.id, x.completed]),
    [
      ["example/tools#7", false],
      ["example/notes#2", true],
    ],
  );
  assert.equal(relations(1)?.blockedBy.unchecked, 1);
  assert.deepEqual(
    relations(3)?.blocking.tasks.map((x) => x.id),
    ["example/notes#1"],
  );
  assert.equal(relations(4), undefined);
});

test("An issue counts its open sub-issues, also those that Ducky cannot see", async (t) => {
  const f = await world(t);
  const node = (number: number, state: string) => {
    const { title, url } = issue("Example/Notes", number);
    return { id: "node", number, title, url, state };
  };
  const nodes = [node(5, "OPEN"), node(6, "CLOSED")];
  f.github["example/notes"].issues = [
    issue("Example/Notes", 1, { subIssues: { nodes, totalCount: 3 } }),
    issue("Example/Notes", 2, { subIssues: { nodes: [], totalCount: 0 } }),
    issue("Example/Notes", 3),
  ];
  await f.link(f.notes.path);
  const { tasks } = await f.snapshot();
  assert.deepEqual(
    [1, 2, 3].map(
      (number) =>
        tasks.find((x) => x.id === "example/notes#" + number)?.openSubtasks,
    ),
    [2, 0, undefined],
  );
});

// Starts an agent on an issue of this project.
async function startOn(
  f: Awaited<ReturnType<typeof world>>,
  projectId: string,
  taskId: string,
) {
  const request: LaunchRequest = {
    requestId: crypto.randomUUID(),
    projectId,
    orchestrator: "paseo",
    provider: "codex",
    profile: "auto",
    taskId,
    instructions: "",
  };
  const data = await f.snapshot("projects/" + projectId);
  const prompt = launchPrompt(request, data);
  return f.post("launch", { ...request, prompt });
}

const opened = async (
  f: Awaited<ReturnType<typeof world>>,
  projectId: string,
  taskId: string,
) => {
  const reply = await f.get(
    `projects/${projectId}/tasks/${encodeURIComponent(taskId)}`,
  );
  const { task, error } = await reply.json();
  return { status: reply.status, id: task?.id, done: task?.completed, error };
};

for (const withAgent of [true, false])
  test(`A merged issue ${withAgent ? "with" : "without"} an agent stays in its project until GitHub lists it as closed`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const f = await world(t);
    const id = "example/notes#12";
    const row = issue("Example/Notes", 12);
    const notes = f.github["example/notes"];
    notes.issues = [row, issue("Example/Notes", 13)];
    const { project } = (await f.link(f.notes.path)).body;
    if (withAgent) assert.equal((await startOn(f, project.id, id)).status, 200);
    // What the page has, once the reads in the background are done.
    const shown = async (seconds: number) => {
      t.mock.timers.tick(seconds * 1000);
      const route = "projects/" + project.id;
      await f.snapshot(route);
      await f.arrived();
      const { tasks, agents, errors } = await f.snapshot(route);
      assert.deepEqual(errors, {});
      const found = tasks.filter((x) => x.id === id && !x.linkedOnly);
      assert.equal(agents.length, withAgent ? 1 : 0);
      if (withAgent) assert.equal(agents[0].taskId, id);
      return found.map((x) => [x.title, x.completed]);
    };
    const open = [[row.title, false]];
    const completed = [[row.title, true]];
    assert.deepEqual(await shown(0), open);

    f.settleMerge("https://github.com/Example/Notes/pull/5", [
      { id, open: true },
    ]);
    assert.deepEqual(await shown(0), open);

    row.state = "CLOSED";
    notes.late = [12];
    assert.deepEqual(await shown(20), completed);
    // GitHub can need more time than Ducky waits for the issue to close.
    for (const seconds of [15, 61, 300, 400])
      assert.deepEqual(await shown(seconds), completed);
    assert.equal((await opened(f, project.id, id)).done, true);

    notes.late = [];
    assert.deepEqual(await shown(301), completed);
    // The list has it, so it is not read alone any more.
    f.reads.length = 0;
    assert.deepEqual(await shown(400), completed);
    assert.deepEqual(
      f.reads.filter((args) => questionOf(args) === "Issue"),
      [],
    );
  });

test("A merged issue stays in its project when GitHub does not answer for it", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const f = await world(t);
  const id = "example/notes#12";
  const row = issue("Example/Notes", 12);
  const notes = f.github["example/notes"];
  notes.issues = [row];
  const { project } = (await f.link(f.notes.path)).body;
  const shown = async (seconds: number) => {
    t.mock.timers.tick(seconds * 1000);
    await f.snapshot("projects/" + project.id);
    await f.arrived();
    const { tasks } = await f.snapshot("projects/" + project.id);
    return tasks
      .filter((x) => x.id === id && !x.linkedOnly)
      .map((x) => [x.title, x.completed]);
  };
  assert.deepEqual(await shown(0), [[row.title, false]]);

  row.state = "CLOSED";
  notes.late = [12];
  notes.viewProblem = "error connecting to api.github.com";
  f.settleMerge("https://github.com/Example/Notes/pull/5", [
    { id, open: true },
  ]);
  for (const seconds of [0, 15, 61])
    assert.deepEqual(await shown(seconds), [[row.title, false]]);

  notes.viewProblem = undefined;
  assert.deepEqual(await shown(15), [[row.title, true]]);
});

test("An issue that was closed before the merge is not waited for", async (t) => {
  const f = await world(t);
  const notes = f.github["example/notes"];
  notes.issues = [
    issue("Example/Notes", 1, { state: "CLOSED" }),
    issue("Example/Notes", 2),
  ];
  // Too old for the closed issues that Ducky lists.
  notes.late = [1];
  const { project } = (await f.link(f.notes.path)).body;
  f.settleMerge("https://github.com/Example/Notes/pull/5", [
    { id: "example/notes#1", open: false },
  ]);
  f.reads.length = 0;
  const { tasks } = await f.snapshot("projects/" + project.id);
  assert.deepEqual(mine(tasks), ["example/notes#2"]);
  assert.ok(f.reads.every((args) => questionOf(args) !== "Issue"));
});

test("An Asana task that no list holds opens, except from the Meta section", async (t) => {
  const f = await world(t);
  const source = { tracker: "asana", kind: "project", id: "7" } as const;
  const { project } = (await f.link(f.notes.path, source)).body;
  const at = (...sections: [string, string][]) => ({
    projects: sections.map(([gid]) => ({ gid, name: "Board " + gid })),
    memberships: sections.map(([gid, name]) => ({
      project: { gid },
      section: { name },
    })),
  });
  const row = (gid: string, more: object) => ({
    gid,
    name: "Asana work",
    permalink_url: "https://app.asana.com/0/7/" + gid,
    workspace: { gid: "1" },
    ...more,
  });
  const heading = (gid: string, name: string) => ({
    gid,
    name,
    completed: false,
    is_rendered_as_separator: true,
  });
  const child = (gid: string) => ({
    gid,
    name: "Asana work",
    completed: false,
  });
  const under = (gid: string) => ({
    parent: { gid, projects: [{ gid: "7", name: "Board 7" }] },
  });
  for (const task of [
    row("50", at(["7", "Work"], ["8", "Meta"])),
    row("51", at(["7", "Meta"], ["8", "Work"])),
    // A task in Meta hides its subtasks, and a list of subtasks has a Meta too.
    row("52", { ...at(["7", "Meta"], ["8", "Work"]), subtasks: [child("53")] }),
    row("53", under("52")),
    row("54", {
      ...at(["7", "Work"]),
      subtasks: [child("55"), heading("56", "Meta:"), child("57")],
    }),
    row("55", under("54")),
    row("57", under("54")),
  ])
    f.state.alone[task.gid] = task;
  const statuses: Record<string, number> = {};
  for (const id of ["50", "51", "53", "55", "57"])
    statuses[id] = (await opened(f, project.id, id)).status;
  assert.deepEqual(statuses, { 50: 200, 51: 404, 53: 404, 55: 200, 57: 404 });
  assert.match((await opened(f, project.id, "51")).error, /Meta section/);
  assert.equal((await startOn(f, project.id, "51")).status, 404);
  assert.deepEqual(f.runs, []);
});

test("An issue that no list holds opens in its project, and only there", async (t) => {
  const f = await world(t);
  const notes = f.github["example/notes"];
  notes.issues = [
    issue("Example/Notes", 1, { state: "CLOSED" }),
    issue("Example/Notes", 2),
  ];
  notes.late = [1];
  f.github["example/tools"].issues = [issue("Example/Tools", 1)];
  const { project } = (await f.link(f.notes.path)).body;
  await f.link(f.tools.path);
  const id = "example/notes#1";
  const route = "projects/" + project.id;
  const list = async () => mine((await f.snapshot(route)).tasks);

  f.reads.length = 0;
  assert.deepEqual(await list(), ["example/notes#2"]);
  assert.ok(f.reads.every((args) => questionOf(args) !== "Issue"));
  assert.deepEqual(await opened(f, project.id, id), {
    status: 200,
    id,
    done: true,
    error: undefined,
  });
  assert.deepEqual(await list(), ["example/notes#2"]);

  // Its agent is shown with it.
  assert.equal((await startOn(f, project.id, id)).status, 200);
  assert.equal((await f.snapshot(route)).agents[0].taskId, id);

  // Nothing asks GitHub about a task that cannot be of this project.
  f.reads.length = 0;
  for (const foreign of ["example/tools#1", "42"]) {
    const { status, error } = await opened(f, project.id, foreign);
    assert.deepEqual(
      [status, error],
      [404, "This task is not in this project."],
    );
    assert.notEqual((await startOn(f, project.id, foreign)).status, 200);
  }
  assert.ok(f.reads.every((args) => questionOf(args) !== "Issue"));
});

test("A task that cannot be read says whether it is gone", async (t) => {
  const f = await world(t);
  const notes = f.github["example/notes"];
  notes.issues = [issue("Example/Notes", 2)];
  const { project } = (await f.link(f.notes.path)).body;
  const gone = await opened(f, project.id, "example/notes#1");
  assert.equal(gone.status, 404);
  assert.match(gone.error, /not on GitHub, or your account cannot see it/);
  notes.viewProblem = "error connecting to api.github.com";
  const unread = await opened(f, project.id, "example/notes#1");
  assert.equal(unread.status, 502);
  assert.match(
    unread.error,
    /could not read this task.*could not reach GitHub/,
  );
  assert.doesNotMatch(unread.error, /not on GitHub|cannot see it/);
});
