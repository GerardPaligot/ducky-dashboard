import "../../testing/setup.ts";
import "../fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { type ProjectServices } from "../../shared/schema/services.ts";
import { type TaskSource } from "../../shared/schema/tasks.ts";
import { withServices } from "../../shared/services.ts";
import { repositoryIn } from "../../services/github/api.ts";
import { hub } from "../../services/github/hub.fixture.ts";
import { sourcesOf } from "./sources.fixture.ts";

const app = "com.example.app";
const pausedAt = "2026-01-01T10:00:00.000Z";
const github: TaskSource = { tracker: "github" };
const asana: TaskSource = { tracker: "asana", kind: "project", id: "7" };

const project = (
  repository: string,
  tasks: TaskSource,
  more: Partial<ProjectServices> = {},
) =>
  withServices(
    {
      ...{ repository, tasks, name: "App", sourceId: "/app" },
      ...{ workspaceId: "/app", workspaceName: "Main" },
    },
    more,
  );

type Project = ReturnType<typeof project>;

const ofAsana = (args: string[]) => {
  if (args[0] === "workspaces") return { data: [{ gid: "1", name: "App" }] };
  if (args[0] === "users") return { data: { gid: "9" } };
  if (args[0] === "projects")
    return { data: { gid: "7", name: "App", workspace: { gid: "1" } } };
  return { data: [] };
};

// Counts the commands of each service.
function world(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 10) });
  const answers = hub();
  for (const name of ["example/app", "example/other"]) answers.add(name, 2, 2);
  const commands: { command: string; args: string[] }[] = [];
  let appProblem: Error | undefined;
  const sources = sourcesOf(async (command, args) => {
    commands.push({ command, args });
    if (command === "uv") {
      if (appProblem) throw appProblem;
      if (args.includes("--doctor")) return { status: "ok" };
      const type = args[args.indexOf("--type") + 1];
      const id = args[args.indexOf("--package") + 1] + type;
      return { type, issues: [{ id: id.replaceAll(".", "") }] };
    }
    return command === "gh" ? answers.run(command, args) : ofAsana(args);
  });
  const read = async (projects: Project[]) => {
    sources.gate.follow(projects);
    const data = await sources.readSources([], undefined, projects);
    await sources.arrived();
    return data;
  };
  return {
    ...{ commands, read, sources },
    refuse: (error?: Error) => void (appProblem = error),
    pass: (minutes: number) => t.mock.timers.tick(minutes * 60_000),
    // The commands that these reads start, by service.
    async starts(work: () => Promise<unknown>) {
      const before = commands.length;
      await work();
      const count = { gh: 0, uv: 0, asana: 0 };
      for (const { command } of commands.slice(before))
        count[command === "gh" || command === "uv" ? command : "asana"]++;
      return count;
    },
  };
}

test("No command starts for a service that no project uses", async (t) => {
  const w = world(t);
  const none = { gh: 0, uv: 0, asana: 0 };
  assert.deepEqual(await w.starts(() => w.read([])), none);
  const { asana: tasks, uv } = await w.starts(() =>
    w.read([project("example/other", github)]),
  );
  assert.deepEqual([tasks, uv], [0, 0]);
  // Nor for the repository that Ducky follows, or for a task that an agent names.
  assert.ok(
    !w.commands.some(({ args }) => repositoryIn(args) === "example/app"),
  );
  assert.deepEqual(
    await w.starts(() =>
      w.sources
        .readSources(["42"], undefined, [project("example/other", github)])
        .then(() => {}),
    ),
    none,
  );
});

test("Two projects with the same repository, list or app share one read", async (t) => {
  const w = world(t);
  const more = { crashes: { app } };
  const one = await w.starts(() =>
    w.read([project("example/app", asana, more)]),
  );
  t.mock.timers.reset();
  const two = world(t);
  assert.deepEqual(
    await two.starts(() =>
      two.read([
        project("example/app", asana, more),
        project("Example/App", asana, more),
      ]),
    ),
    one,
  );
});

test("A paused service shows its last answer, asks nothing, and reads again at once", async (t) => {
  const w = world(t);
  const uses = (pause: { pausedAt?: string }) => [
    project("example/app", github, {
      tasks: { source: github, ...pause },
      code: { repository: "example/app", ...pause },
      crashes: { app, ...pause },
    }),
  ];
  const before = await w.read(uses({}));
  assert.equal(before.issues.length, 2);
  const readAt = before.states!.code.get("example/app")!.readAt;
  w.pass(600);
  let after: typeof before | undefined;
  const during = await w.starts(async () => {
    after = await w.read(uses({ pausedAt }));
    // What the agents of the project make Ducky ask.
    const { sources } = w;
    await sources.readBranchPRs("example/app", "topic").catch(() => {});
    await sources.readHealth("example/app", () => {});
    await assert.rejects(sources.readOpenPR("example/app", 1), /paused/);
    await assert.rejects(
      sources.mergePull("example/app", 1, "squash", "a".repeat(40)),
      /paused/,
    );
    await assert.rejects(
      sources.readPRState("https://github.com/example/app/pull/1"),
      /paused/,
    );
    await assert.rejects(
      sources.readTaskState("example/app#1", true),
      /paused/,
    );
    await assert.rejects(sources.wrotePull("example/app", 1), /paused/);
    await assert.rejects(sources.wroteTask("example/app#1"), /paused/);
  });
  assert.deepEqual(during, { gh: 0, uv: 0, asana: 0 });
  assert.deepEqual(after!.errors, {});
  assert.deepEqual(after!.prs, before.prs);
  assert.deepEqual(after!.tasks, before.tasks);
  assert.deepEqual(after!.issues, before.issues);
  assert.deepEqual(after!.states!.code.get("example/app"), {
    ...{ readAt, problem: undefined },
  });
  const resumed = await w.starts(() => w.read(uses({})));
  assert.ok(resumed.gh > 0 && resumed.uv === 2, JSON.stringify(resumed));
});

test("A repository is read while one of its projects does not pause it", async (t) => {
  const w = world(t);
  const code = { repository: "example/app", pausedAt };
  const paused = project("example/app", asana, { code });
  await w.read([paused, project("example/app", github)]);
  assert.ok(w.commands.some(({ command }) => command === "gh"));
  // Its issues can be paused alone.
  assert.equal(w.sources.gate.isPaused("code", "example/app"), false);
});

test("A pause keeps the last answers for the next start of Ducky", async (t) => {
  const w = world(t);
  const uses = (pause: { pausedAt?: string }) =>
    project("example/app", github, {
      tasks: { source: github, ...pause },
      code: { repository: "example/app", ...pause },
      crashes: { app, ...pause },
    });
  const before = await w.read([uses({})]);
  const kept = JSON.parse(
    JSON.stringify(w.sources.pausedAnswers([uses({ pausedAt })])),
  );
  assert.equal(kept.length, 4);
  assert.deepEqual(w.sources.pausedAnswers([uses({})]), []);
  t.mock.timers.reset();
  const next = world(t);
  next.sources.restoreAnswers(kept);
  next.pass(600);
  let after: typeof before | undefined;
  const none = { gh: 0, uv: 0, asana: 0 };
  assert.deepEqual(
    await next.starts(async () => {
      after = await next.read([uses({ pausedAt })]);
    }),
    none,
  );
  assert.deepEqual(after!.errors, {});
  assert.equal(after!.prs.length, before.prs.length);
  assert.deepEqual(
    after!.issues.map((i) => i.id),
    before.issues.map((i) => i.id),
  );
});

test("Paused tasks stay after a restart, also with an uppercase letter in the repository", async (t) => {
  const w = world(t);
  const uses = (pause: { pausedAt?: string }) =>
    project("Example/App", github, { tasks: { source: github, ...pause } });
  const before = await w.read([uses({})]);
  assert.equal(before.tasks.length, 2);
  const kept = JSON.parse(
    JSON.stringify(w.sources.pausedAnswers([uses({ pausedAt })])),
  );
  // An earlier version of Ducky finds it with this key.
  assert.deepEqual(
    kept.map(({ key, name }: { key: string; name: string }) => [name, key]),
    [["issues", "Example/App"]],
  );
  t.mock.timers.reset();
  const next = world(t);
  next.sources.restoreAnswers(kept);
  const after = await next.read([uses({ pausedAt })]);
  assert.deepEqual(
    after.tasks.map((task) => task.id),
    before.tasks.map((task) => task.id),
  );
});

test("A paused list of Asana asks nothing while another list is read", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1, 10) });
  const answers = hub();
  for (const name of ["example/app", "example/other"]) answers.add(name, 0, 0);
  const asked: string[] = [];
  const row = (gid: string, list: string, more: object = {}) => ({
    ...{ gid, name: "Task " + gid, completed: false },
    permalink_url: "https://app.asana.com/0/1/" + gid,
    ...{ projects: [{ gid: list, name: "App" }], workspace: { gid: "1" } },
    ...{ assignee: { gid: "9" }, dependencies: [], dependents: [], ...more },
  });
  const flag = (args: string[], name: string) =>
    args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
  const sources = sourcesOf(async (command, args) => {
    if (command === "gh") return answers.run(command, args);
    const task = flag(args, "--task");
    const list = flag(args, "--project");
    asked.push(task ?? list ?? args[0]);
    if (args[0] === "projects")
      return { data: { gid: list, name: "App", workspace: { gid: "1" } } };
    if (args[0] !== "tasks") return ofAsana(args);
    if (task) return { data: row(task, "6") };
    return {
      data: [
        list === "7"
          ? // It waits for a task of another list.
            row("71", "7", { dependencies: [{ gid: "99" }] })
          : row("81", "8", { dependencies: [{ gid: "98" }] }),
      ],
    };
  });
  const other: TaskSource = { ...asana, id: "8" };
  const projects = (pause: { pausedAt?: string }) => [
    project("example/app", asana, { tasks: { source: asana, ...pause } }),
    project("example/other", other),
  ];
  const read = async (pause: { pausedAt?: string }) => {
    const all = projects(pause);
    sources.gate.follow(all);
    const resting = new Set(pause.pausedAt ? ["72"] : []);
    const { tasks } = await sources.readSources(
      ["72"],
      undefined,
      all,
      resting,
    );
    await sources.arrived();
    return tasks;
  };
  const before = await read({});
  assert.deepEqual(before.map(({ id }) => id).sort(), ["71", "72", "81"]);
  asked.length = 0;
  t.mock.timers.tick(600 * 60_000);
  assert.deepEqual(await read({ pausedAt }), before);
  // The page of the paused project, and what else asks about its tasks.
  const page = await sources.readProjectSources(
    asana,
    "example/app",
    ["72"],
    undefined,
    true,
  );
  await sources.arrived();
  assert.deepEqual(page.errors, {});
  assert.equal(page.tasks[0].relations!.blockedBy.tasks[0].id, "99");
  await assert.rejects(sources.readTaskState("71", true), /paused/);
  await assert.rejects(sources.readTaskDetail("71"), /paused/);
  assert.ok(asked.includes("8") && asked.includes("98"));
  assert.deepEqual(
    asked.filter((id) => ["7", "71", "72", "99"].includes(id)),
    [],
  );
});

test("An answer of another version of Ducky is read again", async (t) => {
  const w = world(t);
  const uses = (pause: { pausedAt?: string }) => [
    project("example/app", asana, {
      tasks: { source: asana, ...pause },
      crashes: { app, ...pause },
    }),
  ];
  await w.read(uses({}));
  const kept = w.sources.pausedAnswers(uses({ pausedAt }));
  t.mock.timers.reset();
  const next = world(t);
  next.sources.restoreAnswers(
    kept.map((answer) => ({ ...answer, value: { rows: [{ gid: 42 }] } })),
  );
  const paused = await next.read(uses({ pausedAt }));
  assert.deepEqual([paused.tasks, paused.issues], [[], []]);
  const { asana: tasks, uv } = await next.starts(() => next.read(uses({})));
  assert.ok(tasks && uv);
});

test("Each project says its own problem, and the other ones go on", async (t) => {
  const w = world(t);
  const said = Object.assign(Error("private"), {
    stderr: "Play returned HTTP 403. private",
  });
  w.refuse(said);
  const data = await w.read([
    project("example/app", github, { crashes: { app } }),
    project("example/missing", github),
  ]);
  const { code, crashes } = data.states!;
  assert.match(crashes.get(app)!.problem!, /Play Console/);
  assert.match(code.get("example/missing")!.problem!, /GitHub/);
  assert.equal(code.get("example/app")!.problem, undefined);
  assert.ok(data.prs.length);
  assert.doesNotMatch(JSON.stringify([...crashes]), /private/);
  await assert.rejects(w.sources.checkApp(app), /Check its ID/);
  w.refuse();
  await w.sources.checkApp(app);
});

test("Finds the repository of every kind of command", () => {
  for (const args of [
    ["api", "graphql", "-f", "owner=Example", "-f", "name=App", "-f", "query="],
    ["pr", "list", "--repo", "example/app", "--head", "topic"],
    ["pr", "view", "https://github.com/example/app/pull/5", "--json", "state"],
    ["api", "repos/example/app/pulls/5/files?page=1"],
    ["api", "--method", "POST", "repos/example/app/actions/runs/1/rerun"],
  ])
    assert.equal(repositoryIn(args), "example/app", args.join(" "));
  assert.equal(repositoryIn(["api", "user"]), undefined);
});
