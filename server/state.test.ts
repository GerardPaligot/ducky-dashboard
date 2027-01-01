import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { setImmediate, setTimeout as wait } from "node:timers/promises";
import { folder } from "../testing/folder.ts";
import { newDatabase } from "../testing/database.ts";
import { heldBy } from "../shared/held.ts";
import { matchPath } from "../shared/paths.ts";
import { forOverview } from "../shared/history.ts";
import { type ShownDesign } from "../shared/schema/designs.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import {
  type NeedsAnswer,
  type TaskAnswer,
  type WorkAnswer,
} from "../shared/schema/state.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { run } from "../shared/schema/workflows.ts";
import { folderRepository } from "../services/none/index.ts";
import { withoutList } from "../shared/tasks.ts";
import { withServices } from "../shared/services.ts";
import { createContext, type Context } from "./context.ts";
import { historyReads, historyWorld } from "./history.fixture.ts";
import { type Last } from "./refresh.ts";
import { memory } from "./repositories.fixture.ts";
import { fakeServices } from "./services.fixture.ts";
import { createSources } from "./sources/sources.ts";
import { work } from "./routes/work.ts";

type Refused = { error: string; projects?: { id: string; name: string }[] };

async function ask<T>(ducky: Context, address: string) {
  const { pathname, searchParams: query } = new URL(address, "http://ducky");
  for (const { answer, path } of work(ducky)) {
    const params = matchPath(path, pathname);
    if (!params) continue;
    const { body, status } = (await answer({
      ...{ params, query, value: undefined },
    } as Parameters<typeof answer>[0])) as { body: unknown; status: number };
    return { status, body: body as T };
  }
  throw Error("No route has " + address);
}

const needsIn = (ducky: Context, project?: string) =>
  ask<NeedsAnswer>(
    ducky,
    "/api/needs" + (project ? "?project=" + project : ""),
  );
const workIn = (ducky: Context, project?: string) =>
  ask<WorkAnswer>(ducky, "/api/work" + (project ? "?project=" + project : ""));
const taskIn = <T = TaskAnswer>(ducky: Context, id: string, project?: string) =>
  ask<T>(
    ducky,
    `/api/work/${encodeURIComponent(id)}` +
      (project ? "?project=" + project : ""),
  );

// Two projects and what is saved of them.
const at = Date.parse("2026-01-02T10:00:00.000Z");
const taskOf = (name: string, number: number): Task => ({
  ...{ id: `example/${name}#${number}`, title: `Work ${number}` },
  url: `https://github.com/example/${name}/issues/${number}`,
});
const pull = (name: string, number: number, more: Partial<PR> = {}): PR => ({
  ...{ number, title: `Change ${number}`, branch: "topic-" + number },
  url: `https://github.com/example/${name}/pull/${number}`,
  ...{ ci: "failed", review: "pending", mine: true },
  ...more,
});
const linked = (id: string, repository = id): LinkedProject =>
  withServices({
    ...{ id, name: "Project " + id, sourceId: "/work/" + id },
    ...{ repository: "example/" + repository, workspaceName: "Main" },
    ...{ workspaceId: "w-" + id, tasks: { tracker: "github" } },
  });

type Page = Partial<Snapshot> & { last?: Partial<Last> };

function saved(
  t: TestContext,
  pages: Record<string, Page | undefined>,
  more: Partial<Snapshot> = {},
  {
    last,
    peek,
    ...own
  }: { last?: Partial<Last>; peek?: Snapshot } & Partial<Context> = {},
) {
  const real = createContext({
    ...fakeServices,
    dbPath: newDatabase(join(folder("state"), "db.sqlite")),
  });
  t.after(() => real.close());
  const empty = { agents: [], tasks: [], prs: [], errors: {} };
  const ids = Object.keys(pages);
  const views = Object.fromEntries(
    ids.map((id) => [id, { ...empty, ...pages[id] }]),
  );
  const projects = more.projects ?? ids.map((id) => linked(id));
  const overview: Snapshot = {
    ...{ ...empty, projects },
    sources: projects.map(({ name, repository, sourceId }) => ({
      ...{ id: sourceId, name, repository, orchestrators: ["paseo"] },
      ...{ workspaceCount: 0, workspaces: [] },
    })),
    health: projects.map(({ repository }) => ({
      ...{ repository, branch: "main", commit: "a".repeat(40), url: "" },
      ...{ readAt: new Date(at).toISOString(), state: { kind: "passed" } },
    })) as Snapshot["health"],
    prs: Object.values(views).flatMap((v) => v.prs),
    tasks: Object.values(views).flatMap((v) => v.tasks),
    ...more,
  };
  const whole = {
    held: ids.map((id) => heldBy(id, views[id], overview)),
    ...overview,
  };
  const lastOf = (value: Snapshot, more?: Partial<Last>): Last => ({
    ...{ text: JSON.stringify(value), at, behind: false, failing: false },
    ...more,
  });
  return {
    ...real,
    ...own,
    work: {
      last: () => lastOf(forOverview(whole), last),
      peek: () => peek,
    },
    projectView: (id: string) => ({
      last: () => pages[id] && lastOf(views[id], pages[id]?.last),
    }),
  } as unknown as Context;
}

const lines = ({ body }: { body: NeedsAnswer | WorkAnswer | TaskAnswer }) =>
  body.missing.map((m) => [m.source, m.reason, m.projectId]);

test("A source that fails is named, also when nothing needs the owner", async (t) => {
  const ducky = saved(t, { a: {} }, { errors: { paseo: "Paseo is silent." } });
  for (const answer of [
    await needsIn(ducky),
    await needsIn(ducky, "a"),
    await workIn(ducky),
  ]) {
    assert.deepEqual(lines(answer), [["paseo", "Paseo is silent.", undefined]]);
    assert.equal(answer.body.complete, false);
  }
  assert.deepEqual((await needsIn(ducky)).body.items, []);

  const failing = saved(t, { a: {} }, {}, { last: { failing: true } });
  assert.deepEqual(lines(await needsIn(failing)), [
    ["ducky", "Ducky could not refresh its data.", undefined],
  ]);

  const well = saved(
    t,
    { a: {} },
    { errors: { screenshots: "x", backup: "y" } },
  );
  const { body } = await needsIn(well);
  assert.deepEqual([body.missing, body.complete], [[], true]);
});

test("What fails only on the page of a project is only in its answers", async (t) => {
  const task = taskOf("a", 1);
  const cases: [Page, [string, string, string]][] = [
    [{ errors: { github: "No answer." } }, ["github", "No answer.", "a"]],
    [
      { last: { failing: true } },
      ["ducky", "Ducky could not refresh this project.", "a"],
    ],
    [
      { last: { restarted: true } },
      ["ducky", "Ducky started again and has not read this project yet.", "a"],
    ],
  ];
  for (const [page, line] of cases) {
    const ducky = saved(t, {
      a: { tasks: [task], ...page },
      b: { tasks: [taskOf("b", 1)], errors: { screenshots: "x" } },
    });
    for (const answer of [
      await workIn(ducky),
      await workIn(ducky, "a"),
      await taskIn(ducky, task.id),
      await needsIn(ducky, "a"),
    ]) {
      assert.equal(answer.status, 200);
      assert.deepEqual(lines(answer), [line]);
      assert.equal(answer.body.complete, false);
    }
    for (const answer of [
      await needsIn(ducky),
      await workIn(ducky, "b"),
      await needsIn(ducky, "b"),
      await taskIn(ducky, taskOf("b", 1).id),
    ])
      assert.deepEqual([lines(answer), answer.body.complete], [[], true]);
  }
});

test("A project is only told about the sources that it uses", async (t) => {
  const services = (
    id: string,
    more: Partial<Parameters<typeof withServices>[0]>,
  ) => withServices({ ...linked(id), services: undefined, ...more });
  const orca = linked("orca");
  const projects = [
    linked("issues"),
    {
      ...orca,
      services: { ...orca.services, agents: { tools: ["orca" as const] } },
    },
    services("list", {
      tasks: { tracker: "asana", kind: "project", id: "345" },
    }),
    services("folder", {
      repository: folderRepository("/work/folder"),
      tasks: withoutList("/work/folder"),
    }),
  ];
  const cases = {
    paseo: ["issues", "list", "folder"],
    orca: ["issues", "orca", "list", "folder"],
    asana: ["list"],
    github: ["issues", "orca", "list"],
    githubTasks: ["issues", "orca"],
    findings: ["issues", "orca", "list"],
    health: ["issues", "orca", "list"],
    githubAccount: ["issues", "orca", "list"],
  };
  for (const [place, expected] of Object.entries(cases)) {
    const pages = Object.fromEntries(projects.map(({ id }) => [id, {}]));
    const errors = { [place]: "No answer." };
    const ducky = saved(t, pages, { projects, errors });
    const told: string[] = [];
    for (const { id } of projects) {
      const { missing } = (await needsIn(ducky, id)).body;
      if (missing.some((m) => m.source === place && !m.projectId))
        told.push(id);
    }
    assert.deepEqual(told, expected, place);
  }
});

test("One source is named once for one project", async (t) => {
  const uses = [{ id: "github", role: "code" as const, problem: "Off." }];
  const ducky = saved(
    t,
    { a: { errors: { github: "No answer." } } },
    { projects: [{ ...linked("a"), uses }] },
  );
  assert.deepEqual(lines(await workIn(ducky)), [["github", "No answer.", "a"]]);
});

test("The age is the one of the oldest part", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: at + 60_000 });
  const pullsReadAt = new Date(at - 120_000).toISOString();
  const ducky = saved(t, {
    a: { last: { at: at - 60_000 } },
    b: {},
    c: { pullsReadAt },
  });
  assert.equal((await needsIn(ducky)).body.age, 60);
  const { body } = await workIn(ducky);
  assert.equal(body.age, 180);
  assert.deepEqual(
    body.projects.map((p) => [p.age, p.listed]),
    [
      [120, true],
      [60, true],
      [180, true],
    ],
  );
});

test("The age counts a source that is paused or silent", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: at + 60_000 });
  const before = (seconds: number) =>
    new Date(at + 60_000 - 1000 * seconds).toISOString();
  const code = { id: "github", role: "code" as const };
  const using = (id: string, more: Partial<LinkedProject>) => ({
    ...linked(id),
    ...more,
  });
  const ducky = saved(
    t,
    { a: {}, b: {}, c: {}, d: {} },
    {
      projects: [
        using("a", {
          uses: [{ ...code, pausedAt: before(100), readAt: before(130) }],
        }),
        // Nothing was read since Ducky started.
        using("b", { uses: [{ ...code, pausedAt: before(200) }] }),
        using("c", {
          outage: { reason: "Silent.", readAt: before(300), blocked: true },
        }),
        using("d", { uses: [{ ...code, readAt: before(10) }] }),
      ],
    },
  );
  const ages = [130, 200, 300, 60];
  for (const ask of [needsIn, workIn]) {
    const { body } = await ask(ducky);
    assert.equal(body.age, 300);
    assert.deepEqual(
      body.projects.map((p) => p.age),
      ages,
    );
    for (const [i, id] of ["a", "b", "c", "d"].entries()) {
      const { body } = await ask(ducky, id);
      assert.deepEqual([body.age, body.projects[0].age], [ages[i], ages[i]]);
    }
  }
  // A pause is a choice of the owner, so nothing is missing.
  assert.equal((await needsIn(ducky, "a")).body.complete, true);
});

const [one, two] = [1, 2].map((n) => `5a0c8c0e-6d3b-4c56-9d0c-0d8f6d3f7a1${n}`);

test("A design that the overview leaves out is still part of its task", async (t) => {
  const task = taskOf("a", 1);
  const over: ShownDesign = {
    ...{ id: crypto.randomUUID(), projectId: one, taskId: task.id },
    ...{ title: "Work 1", path: "specs/task.md" },
    createdAt: new Date(at).toISOString(),
    state: { kind: "approved", at: new Date(at).toISOString() },
    designer: { orchestrator: "paseo" },
    builder: { requestId: crypto.randomUUID() },
    stuck: "Its builder waits for you.",
  };
  const whole: Partial<Snapshot> = { designs: [over] };
  assert.deepEqual(
    forOverview({ ...whole, agents: [], tasks: [], prs: [], errors: {} })
      .designs,
    [],
  );
  const known = { [one]: { tasks: [task] } };
  const needsOf = async (ducky: Context) =>
    (await taskIn(ducky, task.id)).body.needs.map((n) => n.key);
  const peek = { ...whole, agents: [], tasks: [], prs: [], errors: {} };
  assert.deepEqual(await needsOf(saved(t, known, {}, { peek })), [
    "Design:" + over.id,
  ]);
  assert.deepEqual(await needsOf(saved(t, known)), []);
});

test("A workflow of a project that is not linked any more is in no answer", async (t) => {
  const task = taskOf("a", 1);
  const of = (projectId: string) =>
    run.parse({
      ...{ id: crypto.randomUUID(), projectId, taskId: task.id },
      ...{ title: "Work 1", createdAt: new Date(at).toISOString(), next: {} },
      ...{ state: { kind: "ready", at: new Date(at).toISOString() } },
      ...{ dismissed: true, result: {} },
    });
  const runs = [of(one), of(two)];
  const ask = async (own: typeof runs) => {
    const ducky = saved(t, { [one]: { tasks: [task] } });
    ducky.workflows = { ...ducky.workflows, runs: () => own };
    ducky.projects = { ...ducky.projects, list: () => [linked(one, "a")] };
    return (await taskIn(ducky, task.id)).body.workflowId;
  };
  assert.equal(await ask(runs), runs[0].id);
  assert.equal(await ask([runs[1]]), undefined);
});

test("A project that is not available and one with an outage give their reason", async (t) => {
  const outage = { reason: "Paseo does not answer.", blocked: true };
  const ducky = saved(
    t,
    { a: {}, b: {} },
    {
      projects: [{ ...linked("a"), outage }, linked("b")],
      unavailable: [
        {
          ...{ id: "gone", name: "Gone", repository: "example/gone" },
          ...{ sourceId: "/work/gone", reason: "removed" },
          detail: "Its folder is not there.",
        },
      ],
    },
  );
  const away = ["project", "Its folder is not there.", "gone"];
  const out = ["project", "Paseo does not answer.", "a"];
  for (const answer of [await needsIn(ducky), await workIn(ducky)])
    assert.deepEqual(lines(answer), [out, away]);
  assert.deepEqual(lines(await needsIn(ducky, "a")), [out]);
  assert.deepEqual(lines(await needsIn(ducky, "b")), []);
  const { body, status } = await workIn(ducky, "gone");
  assert.deepEqual([status, body.projects], [200, []]);
  assert.deepEqual(lines(await workIn(ducky, "gone")), [away]);
});

test("A pause is not missing, unless the list was never read", async (t) => {
  const project = linked("a");
  const paused = (pausedAt?: string) => ({
    ...project,
    uses: [{ id: "github", role: "tasks" as const, problem: "Off.", pausedAt }],
  });
  const ask = async (use: LinkedProject, held?: Snapshot["held"]) =>
    lines(
      await needsIn(
        saved(t, { a: {} }, { projects: [use], ...(held && { held }) }),
      ),
    );
  assert.deepEqual(await ask(paused()), [["github", "Off.", "a"]]);
  assert.deepEqual(await ask(paused("2026-01-01T00:00:00.000Z")), []);
  // Without an entry, nothing of the project is at work, which is no doubt.
  assert.deepEqual(await ask(paused("2026-01-01T00:00:00.000Z"), []), []);
  const [unread] = await ask(paused("2026-01-01T00:00:00.000Z"), [
    {
      ...{ projectId: "a", agents: [], prs: [], tasks: [] },
      ...{ others: { prs: [], tasks: [] }, unread: true },
    },
  ]);
  assert.deepEqual(unread, [
    ...["project", "Ducky could not read everything in this project.", "a"],
  ]);
});

test("What is in two projects is said once, and what is in none is apart", async (t) => {
  const both = { tasks: [taskOf("a", 1)], prs: [pull("a", 7)] };
  const alone = pull("else", 8);
  const lone = taskOf("else", 2);
  const ducky = saved(
    t,
    { a: both, b: both },
    {
      projects: [linked("a"), linked("b", "a")],
      prs: [pull("a", 7), alone],
      tasks: [taskOf("a", 1), lone],
    },
  );
  const { body } = await needsIn(ducky);
  assert.deepEqual((await needsIn(ducky, "a")).body.items, body.items);
  assert.deepEqual(
    body.items.map((i) => [i.title, i.projects.map((p) => p.id)]),
    [["Change 7", ["a", "b"]]],
  );
  assert.equal(body.count, 1);
  assert.deepEqual(
    body.outside.map((i) => i.title),
    ["Change 8"],
  );
  assert.deepEqual(
    (await workIn(ducky)).body.outside.map((i) => i.id),
    [lone.id],
  );
  const refused = await taskIn<Refused>(ducky, taskOf("a", 1).id);
  assert.equal(refused.status, 409);
  assert.equal(
    refused.body.error,
    "This task is in several projects. Add the project.",
  );
  assert.deepEqual(
    refused.body.projects?.map((p) => p.id),
    ["a", "b"],
  );
  const one = await taskIn(ducky, taskOf("a", 1).id, "b");
  assert.deepEqual([one.status, one.body.project?.id], [200, "b"]);
  const outside = await taskIn(ducky, lone.id);
  assert.deepEqual([outside.status, outside.body.project], [200, undefined]);
});

test("A task that is on a page only because work names it is not in that project", async (t) => {
  const task = taskOf("a", 1);
  const other = taskOf("else", 3);
  const ducky = saved(
    t,
    {
      a: { tasks: [task, other] },
      b: { tasks: [{ ...task, linkedOnly: true }] },
    },
    { tasks: [task, other] },
  );
  const one = await taskIn(ducky, task.id);
  assert.deepEqual([one.status, one.body.project?.id], [200, "a"]);
  // The list of the project has it, so it is not outside.
  assert.deepEqual((await workIn(ducky)).body.outside, []);
});

test("An older page shows the newest state that Ducky knows", async (t) => {
  const ducky = saved(t, { a: { prs: [pull("a", 7, { readAt: at })] } });
  ducky.latest.pulls([pull("a", 7, { readAt: at + 1, title: "Renamed" })]);
  const { body } = await needsIn(ducky);
  assert.deepEqual(
    body.items.map((i) => i.title),
    ["Renamed"],
  );
  const task = { ...taskOf("a", 1), readAt: at };
  const older = saved(t, { a: { tasks: [task] } });
  older.latest.tasks([{ ...task, readAt: at + 1, title: "Renamed too" }]);
  assert.equal(
    (await workIn(older)).body.projects[0].tasks[0].title,
    "Renamed too",
  );
});

test("What the overview learned after the page of a project is in its answers", async (t) => {
  const [first, second, third] = [1, 2, 3].map((n) => taskOf("a", n));
  const agent = (id: string, status: string) =>
    ({
      ...{ id, status, title: "Agent " + id, orchestrator: "paseo" },
      ...{ provider: "codex", canStop: true, canOpen: false, unread: true },
      ...{ taskId: first.id, updatedAt: new Date(at).toISOString() },
    }) as Snapshot["agents"][number];
  const agents = [agent("one", "waiting")];
  const prs = [pull("a", 7, { taskIds: [first.id] })];
  const now = { agents, prs, tasks: [first, second, third] };
  const more = {
    ...{ agents, prs, tasks: [first, second, third] },
    held: [heldBy("a", now, { prs, tasks: now.tasks })],
  };
  const old = {
    agents: [agent("gone", "running")],
    tasks: [first, { ...third, linkedOnly: true as const }],
  };
  const hours = 3 * 3_600_000;
  const ducky = saved(t, { a: { ...old, last: { at: at - hours } } }, more);
  const { body } = await workIn(ducky);
  const [project] = body.projects;
  assert.deepEqual(
    project.tasks.map((x) => [x.id, x.needsYou, x.pulls.map((p) => p.number)]),
    [
      [first.id, true, [7]],
      [third.id, false, []],
      [second.id, false, []],
    ],
  );
  assert.deepEqual(body.outside, []);
  assert.equal(project.readAt, new Date(at - hours).toISOString());
  const one = await taskIn(ducky, first.id, "a");
  assert.deepEqual(
    one.body.agents.map((a) => a.id),
    ["one"],
  );
  assert.equal((await taskIn(ducky, second.id, "a")).status, 200);

  // A page that is newer than the overview is right as it is.
  const newer = saved(t, { a: { ...old, last: { at: at + 1 } } }, more);
  assert.deepEqual(
    (await workIn(newer)).body.projects[0].tasks.map((x) => x.id),
    [first.id],
  );
});

test("What is not there has a refusal", async (t) => {
  const ducky = saved(t, { a: { tasks: [taskOf("a", 1)] } });
  const notThere = "This project is not in Ducky.";
  for (const { body, status } of [
    await ask<Refused>(ducky, "/api/needs?project=x"),
    await ask<Refused>(ducky, "/api/work?project=x"),
    await taskIn<Refused>(ducky, taskOf("a", 1).id, "x"),
  ])
    assert.deepEqual([status, body.error], [404, notThere]);
  const { body, status } = await taskIn<Refused>(ducky, taskOf("a", 9).id);
  assert.equal(status, 404);
  assert.match(body.error, /^No list that Ducky saved has this task\./);
  assert.equal((await ask<Refused>(ducky, "/api/work/nothing")).status, 404);
});

test("Without its page, a project has only the tasks of the owner", async (t) => {
  const task = taskOf("a", 1);
  const other = taskOf("else", 2);
  const held = [
    {
      ...{ projectId: "a", agents: [], prs: [] },
      tasks: [{ id: task.id }, { id: other.id, linkedOnly: true as const }],
      others: { prs: [], tasks: [] },
    },
  ];
  // The page of a project that Ducky could not find has no text.
  for (const page of [undefined, { last: { text: "" } }]) {
    const more = { held, tasks: [task, other, taskOf("a", 3)] };
    const { body } = await workIn(saved(t, { a: page }, more));
    assert.deepEqual(
      body.projects.map((p) => [p.listed, p.tasks.map((x) => x.id)]),
      [[false, [task.id, taskOf("a", 3).id]]],
    );
  }
  const ducky = saved(t, { a: undefined }, { tasks: [task] });
  const { body } = await workIn(ducky);
  assert.deepEqual(
    body.projects.map((p) => [p.listed, p.tasks.map((x) => x.id)]),
    [[false, [task.id]]],
  );
  assert.deepEqual(body.outside, []);
});

test("Nothing private leaves", async (t) => {
  const task = { ...taskOf("a", 1), author: "colleague-login" };
  const agent = {
    ...{ id: "one", title: "Agent one", orchestrator: "paseo" as const },
    ...{ provider: "codex", account: "secret-account", status: "failed" },
    ...{ canStop: true, canOpen: false, unread: true, taskId: task.id },
    updatedAt: new Date(at).toISOString(),
    checkout: "/private/folder/tree",
    workspace: { id: "/private/folder/tree", name: "Main" },
  } as unknown as Snapshot["agents"][number];
  const page = {
    ...{ tasks: [task], agents: [agent] },
    prs: [{ ...pull("a", 7), taskIds: [task.id], author: "colleague-login" }],
  };
  const ducky = saved(t, { a: page }, { agents: [agent] });
  const { body } = await taskIn(ducky, task.id);
  assert.equal(body.agents.length, 1);
  for (const answer of [
    await needsIn(ducky),
    await needsIn(ducky, "a"),
    await workIn(ducky),
    { body },
  ])
    assert.doesNotMatch(
      JSON.stringify(answer.body),
      /colleague-login|secret-account|private|\/work\//,
    );
});

// A real Ducky with its invented folders and tools, which counts what it asks them.
function real(t: TestContext) {
  const at = folder("state");
  const world = historyWorld(at, memory);
  const reads = historyReads();
  const asked = { count: 0 };
  const start = () => {
    const ducky = createContext({
      ...fakeServices,
      ...createSources((command, args, heard) => {
        asked.count++;
        return Promise.resolve(reads(command, args, heard));
      }),
      ...{ dbPath: world.dbPath, home: at, shared: true },
      orchestrators: [
        world.tool(async () => {
          asked.count++;
        }),
      ],
    });
    let open = true;
    const stop = () => {
      if (open) ducky.close();
      open = false;
    };
    t.after(stop);
    return { ...ducky, stop };
  };
  return { asked, start, world };
}

test("The three answers read and start nothing, and one from before a restart says so", async (t) => {
  const { asked, start, world } = real(t);
  const first = start();
  const none = await ask<Refused>(first, "/api/needs");
  assert.deepEqual(
    [none.status, none.body.error, asked.count],
    [409, "Ducky has not read anything yet. Try again in a minute.", 0],
  );
  await first.work.next();
  await first.compared();
  await first.work.next();
  const [{ id: project }] = world.projects;
  await first.projectView(project).next();
  // The open project reads what broke after its merges in the background.
  let before: number;
  do {
    before = asked.count;
    await wait(200);
  } while (before !== asked.count);

  const all = async (ducky: Context) => {
    const work = await workIn(ducky);
    const [{ id }] = work.body.projects.find((p) => p.id === project)!.tasks;
    const answers = [
      ...[work, await needsIn(ducky), await needsIn(ducky, project)],
      await taskIn(ducky, id, project),
    ];
    for (const { body, status } of answers) {
      assert.equal(status, 200, JSON.stringify(body));
      const text = JSON.stringify(body);
      assert.ok(!text.includes(world.root), "a folder is in an answer");
      // An ID can have this text inside.
      assert.doesNotMatch(text, /\bacc-1/, "an account is in an answer");
    }
    return answers.map(({ body }) => body);
  };
  assert.deepEqual(
    (await all(first)).map((a) => a.behind),
    [undefined, undefined, undefined, undefined],
  );
  first.changed();
  assert.deepEqual(
    (await all(first)).map((a) => a.behind),
    [true, true, true, true],
  );
  await setImmediate();
  assert.equal(asked.count, before);
  first.stop();

  const again = start();
  for (const { age, complete, missing } of await all(again)) {
    assert.ok(age >= 0);
    assert.equal(complete, false);
    assert.ok(
      missing.some((m) => /^Ducky started again/.test(m.reason)),
      JSON.stringify(missing),
    );
  }
  await setImmediate();
  assert.equal(asked.count, before);
});
