import "../testing/setup.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { wholePage } from "./whole-page.fixture.ts";
import { test } from "node:test";
import { diskHere } from "./computers/disk.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type ServicesRequest } from "../shared/schema/services.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { usesTool } from "../shared/services.ts";
import { found, inReview, local } from "./local.fixture.ts";
import { claudeLine, recordHome } from "./records.fixture.ts";
import { openRecords } from "./records.ts";
import { openProjects } from "./storage/projects.ts";
import {
  automatic,
  noteOf,
  review,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const issues = { tracker: "github" } as const;
const asana = { tracker: "asana", kind: "project", id: "7" } as const;

const change = (w: World, more: Partial<ServicesRequest> = {}) =>
  w.post("projects/services", {
    ...{ projectId: w.project.id, tools: ["paseo", "orca"], tasks: issues },
    ...more,
  });

const saved = async (...args: Parameters<typeof change>) => {
  const { status, body } = await change(...args);
  assert.equal(status, 200, JSON.stringify(body));
};

const pause = async (w: World, role: string, paused: boolean) => {
  const { status } = await w.post("projects/pause", {
    ...{ projectId: w.project.id, role, paused },
  });
  assert.equal(status, 200);
};

const whole = (w: { get: World["get"]; dbPath: string }) =>
  wholePage(async (route) => (await w.get(route)).body as Snapshot, w.dbPath);

const projectOf = async (w: World) => (await whole(w)).projects![0];

const agentsOf = async (w: World) => (await whole(w)).agents.map((a) => a.id);

// How often Ducky asks a tool for its agents.
function count(w: World, id: OrchestratorId) {
  const tool = w.services.orchestrators.find((o) => o.id === id)!;
  const { inventory } = tool;
  const asked = { times: 0 };
  tool.inventory = () => {
    asked.times++;
    return inventory();
  };
  return asked;
}

test("The task list changes, and the rest of the project stays", async (t) => {
  const w = await world(t);
  w.services.checkTasks = async () => ({ name: "Plans" });
  const old = await w.launch({ ...w.approved(), workflow: undefined });
  await w.observe();
  const before = await whole(w);
  await saved(w, { tasks: asana });
  const after = await whole(w);
  const [project] = after.projects!;
  assert.deepEqual(
    [project.id, project.name, project.tasks],
    [w.project.id, "Plans", asana],
  );
  assert.deepEqual(after.bots, before.bots);
  assert.deepEqual(after.workflows, before.workflows);
  assert.deepEqual(after.assignments, before.assignments);
  // The agent still names its issue, although no project has these any more.
  const agent = after.agents.find((a) => a.id === w.agent(old.requestId))!;
  assert.equal(agent.taskId, "example/app#1");
  assert.deepEqual(after.errors, {});
});

test("A plan or a workflow that is not finished keeps the task list", async (t) => {
  const w = await world(t);
  await w.launch();
  await w.plan("earlier", {
    ...w.approved({ taskId: "example/app#2" }),
    workflow: undefined,
  });
  const { status, body } = await change(w, { tasks: asana });
  assert.equal(status, 409);
  assert.match(body.error, /the planned agent of “Issue 2”/);
  assert.match(body.error, /the workflow of “Issue 1”/);
  assert.deepEqual((await projectOf(w)).tasks, issues);
  // The other services can change.
  await saved(w, { tools: ["paseo"] });
});

// What the version before stored of a project that showed the crashes of an app.
const crashes = { app: "com.example.app", pausedAt: "2026-01-01T10:00:00Z" };

const withDb = <T>(w: World, use: (db: DatabaseSync) => T) => {
  const db = new DatabaseSync(w.dbPath);
  try {
    return use(db);
  } finally {
    db.close();
  }
};

const storedServices = (w: World) =>
  withDb(w, (db) =>
    db
      .prepare("SELECT services FROM projects")
      .all()
      .map((row) => JSON.parse(String(row.services))),
  );

test("A project that had an app works without it, and a return finds the app", async (t) => {
  const w = await world(t);
  const before = await projectOf(w);
  await w.restart(() =>
    withDb(w, (db) =>
      db
        .prepare(
          "UPDATE projects SET services = json_set(services, '$.crashes', json(?))",
        )
        .run(JSON.stringify(crashes)),
    ),
  );
  assert.deepEqual(await projectOf(w), before);
  await saved(w, { tools: ["paseo"] });
  await pause(w, "tasks", true);
  await pause(w, "tasks", false);
  assert.deepEqual((await projectOf(w)).uses?.map((s) => s.role).sort(), [
    ...["agents", "code", "tasks"],
  ]);
  // Also after the owner removes the folder and adds it again.
  const { sourceId, workspaceId } = before;
  await w.post("projects/remove", { sourceId });
  const again = await w.post("projects", {
    ...{ sourceId, workspaceId, tasks: issues },
  });
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.deepEqual(
    storedServices(w).map((s) => s.crashes),
    [crashes],
  );
});

test("A page of the version before changes nothing, and has to be refreshed", async (t) => {
  const w = await world(t);
  const before = storedServices(w);
  const { origin } = w.page();
  const old = { projectId: w.project.id, tools: ["paseo"], tasks: issues };
  const requests: [string, object][] = [
    ["projects/services", { ...old, app: crashes.app }],
    ["projects/pause", { ...old, role: "crashes", paused: true }],
  ];
  for (const [path, body] of requests) {
    // Its token is the one of the server that stopped.
    const late = await fetch(origin + "/api/" + path, {
      method: "POST",
      headers: {
        ...{ origin, "content-type": "application/json" },
        "x-ducky-token": "old",
      },
      body: JSON.stringify(body),
    });
    assert.equal(late.status, 403);
    assert.match((await late.json()).error, /^Refresh the dashboard/);
    assert.equal((await w.post(path, body)).status, 400);
  }
  assert.equal((await w.get("trace?id=1&app=" + crashes.app)).status, 404);
  assert.deepEqual(storedServices(w), before);
  assert.equal((await w.get("snapshot")).status, 200);
});

test("The agents of a removed tool stay until they end, and then nothing asks it", async (t) => {
  const w = await world(t, {}, "orca");
  const request = await w.launch({ ...w.approved(), workflow: undefined });
  const id = w.agent(request.requestId);
  const orca = count(w, "orca");
  await saved(w, { tools: ["paseo"] });
  assert.ok((await agentsOf(w)).includes(id));
  assert.equal(usesTool(await projectOf(w), "orca"), false);
  const refused = await w.post(
    "launch",
    w.approved({ taskId: "example/app#2" }),
  );
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /does not use Orca any more/);
  // What it said is still to read.
  w.end(id);
  await w.observe();
  assert.ok((await agentsOf(w)).includes(id));
  w.set(id, { unread: false });
  await w.observe();
  assert.ok(!(await agentsOf(w)).includes(id));
  const { times } = orca;
  assert.ok(times);
  // Nor when it does not answer.
  w.state.down = ["orca"];
  w.pass(5);
  await w.observe();
  assert.deepEqual((await whole(w)).errors, {});
  assert.equal(orca.times, times);
  // The form can turn it on again.
  w.state.down = [];
  await saved(w);
  assert.equal(usesTool(await projectOf(w), "orca"), true);
});

test("A planned agent in a removed tool needs the owner", async (t) => {
  const w = await world(t, {}, "orca");
  await w.plan("earlier");
  await saved(w, { tools: ["paseo"] });
  w.end("earlier");
  await w.observe();
  await w.observe();
  const [plan] = (await whole(w)).plans!.list;
  assert.equal(plan.state.kind, "stopped");
  assert.match(JSON.stringify(plan.state), /does not use Orca any more/);
  assert.equal(w.state.started.length, 0);
});

test("A workflow waits while its code is paused, and then goes on by itself", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  w.end(review(request));
  await pause(w, "code", true);
  const news = await w.news();
  const { findingReads } = w.state;
  // Much longer than a step can last.
  for (let i = 0; i < 4; i++) {
    w.pass(600);
    await w.observe();
  }
  assert.equal(w.state.findingReads, findingReads);
  assert.match(await noteOf(w), /Code is paused in this project/);
  assert.deepEqual(await w.news(), news);
  await pause(w, "code", false);
  await w.observe();
  assert.equal(await w.at(), "ready");
});

test("A workflow waits at its next review while its tasks are paused", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  await pause(w, "tasks", true);
  // Its author goes on, and the pull request opens.
  w.openPull(request);
  w.end(w.agent(request.requestId));
  await w.observe();
  const started = w.state.started.length;
  // Longer than a workflow can last.
  w.pass(20 * 24 * 60);
  await w.observe();
  assert.equal(w.state.started.length, started);
  assert.equal(await w.at(), "waiting review");
  assert.match(await noteOf(w), /Tasks are paused in this project/);
  await pause(w, "tasks", false);
  await w.observe();
  assert.equal(w.state.started.length, started + 1);
});

test("A pause of the code during a check starts no review in Ducky", async (t) => {
  const w = await local(t);
  await w.writes();
  const tool = w.services.orchestrators.find((o) => o.id === "paseo")!;
  const { answer } = tool;
  // Ducky reads that the author committed the work just before it starts the reviewers.
  tool.answer = async (id) => {
    await pause(w, "code", true);
    return answer(id);
  };
  const started = w.state.started.length;
  await w.commits();
  assert.equal(w.state.started.length, started);
  assert.match(await noteOf(w), /Code is paused in this project/);
  tool.answer = answer;
  await pause(w, "code", false);
  await w.observe();
  assert.ok(w.state.started.length > started);
});

test("A reviewer in Ducky sends its review while the tasks are paused", async (t) => {
  const w = await inReview(t);
  w.sql("UPDATE projects SET taskSource='asana:project:7'");
  await pause(w, "tasks", true);
  const title = "Prepare the sample partner page";
  const read = w.services.readProjectSources;
  let known = false;
  // Only the last answer is there, for who takes an older one.
  w.services.readProjectSources = async (...given) => ({
    ...(await read(...given)),
    tasks:
      known && given[4] ? [{ id: "1200000000000009", title, url: "" }] : [],
    errors: given[4] ? {} : { asana: "Tasks are paused." },
  });
  const review = [found("The list is empty.")];
  assert.equal((await w.sends(review)).status, 502);
  known = true;
  const told = await w.sends([found(`It is “${title}”.`)]);
  assert.match(told.body.problems[0].problem, /the title of a task/);
  assert.equal((await w.sends(review)).status, 200);
});

test("A pause is not a limit that a workflow went over", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  await w.observe();
  // Its agent has the message that asks for the pull request, and did not start yet.
  await pause(w, "code", true);
  w.pass(600);
  await w.observe();
  await pause(w, "code", false);
  await w.observe();
  assert.match(await w.at(), /^waiting/);
});

test("A plan and a click wait for the code of the project", async (t) => {
  const w = await world(t);
  const planned = await w.plan("earlier");
  await pause(w, "code", true);
  w.end("earlier");
  await w.observe();
  await w.observe();
  const [plan] = (await whole(w)).plans!.list;
  assert.equal(plan.state.kind, "waiting");
  assert.match(JSON.stringify(plan.state), /Code is paused in this project/);
  assert.equal(w.state.started.length, 0);
  const click = await w.post("launch", {
    ...{ ...w.approved(), workflow: undefined },
    ...{ taskId: undefined, prNumber: 7, revision: "a".repeat(40) },
  });
  assert.equal(click.status, 502);
  assert.match(click.body.error, /Code is paused in this project/);
  await pause(w, "code", false);
  await w.observe();
  assert.deepEqual(
    w.state.started.map((s) => s.requestId),
    [planned.requestId],
  );
});

test("A project without a tool does not hear that this tool is silent", async (t) => {
  const w = await world(t, automatic);
  await saved(w, { tools: ["paseo"] });
  const other = await w.addProject();
  // An open page reads both tools, so each is known to have the new folder.
  await whole(w);
  w.state.down = ["orca"];
  await w.launch();
  await w.observe();
  const { projects } = await whole(w);
  const problems = (id: string) =>
    projects!.find((p) => p.id === id)!.uses!.filter((s) => s.problem);
  assert.deepEqual(problems(w.project.id), []);
  const [tool] = projects!.find((p) => p.id === w.project.id)!.uses!;
  assert.equal(tool.id, "paseo");
  assert.ok(Date.now() - Date.parse(tool.readAt!) < 60_000);
  assert.deepEqual(
    problems(other.id).map((s) => s.id),
    ["orca"],
  );
});

test("A silent tool leaves a project that has no agent there", async (t) => {
  const w = await world(t);
  const other = await w.addProject();
  await whole(w);
  w.state.down = ["orca"];
  await saved(w, { tools: ["paseo"] });
  await w.observe();
  const { projects } = await whole(w);
  const now = projects!.find((p) => p.id === w.project.id)!;
  assert.equal(now.services.agents.leaving, undefined);
  assert.deepEqual(
    now.uses!.filter((s) => s.problem),
    [],
  );
  // The other one still uses it.
  assert.ok(
    projects!
      .find((p) => p.id === other.id)!
      .uses!.some((s) => s.id === "orca" && s.problem),
  );
  await w.plan("earlier");
  w.end("earlier");
  await w.observe();
  await w.observe();
  assert.equal(w.state.started.length, 1);
});

test("A silent tool stays while the project has an agent there", async (t) => {
  const w = await world(t, {}, "orca");
  await w.launch({ ...w.approved(), workflow: undefined });
  w.state.down = ["orca"];
  await saved(w, { tools: ["paseo"] });
  await w.observe();
  const leaving = async () => (await projectOf(w)).services.agents.leaving;
  assert.deepEqual(await leaving(), ["orca"]);
  // Ducky does not know after a restart what the tool had, but it knows the launch.
  await w.restart();
  assert.deepEqual(await leaving(), ["orca"]);
});

test("An agent in a tool that the project does not use holds the message to its author", async (t) => {
  const w = await world(t, automatic);
  await saved(w, { tools: ["paseo"] });
  const request = await w.launch();
  w.write(request);
  const [author] = w.state.agents;
  w.state.agents.push({
    ...{ ...author, id: "guest", launchId: undefined, status: "running" },
    tool: "orca",
  });
  await w.observe();
  assert.match(await noteOf(w), /Another agent is working in this worktree/);
  assert.equal(w.state.sent.length, 0);
  w.state.agents.pop();
  await w.observe();
  assert.equal(w.state.sent.length, 1);
});

test("The search of Asana says why it does not work", async (t) => {
  const w = await world(t);
  w.services.searchTasks = async () => {
    throw Object.assign(Error("private"), {
      stderr: "Asana API returned HTTP 401",
    });
  };
  await w.restart();
  const { status, body } = await w.get("task-lists?tracker=asana&q=app");
  assert.equal(status, 502);
  assert.match(body.error, /Asana/);
  assert.doesNotMatch(body.error, /Internal|private/);
});

test("Only a service with several places lets the owner choose one", async (t) => {
  const w = await world(t);
  const chosen: string[][] = [];
  const places = [{ id: "1", name: "One" }];
  w.services.readPlaces = async () => ({ places, fixed: false });
  w.services.choosePlace = async (...of) => void chosen.push(of);
  await w.restart();
  assert.deepEqual((await w.get("task-places?tracker=asana")).body, {
    places,
    fixed: false,
  });
  const choice = { tracker: "asana", id: "1" };
  assert.equal((await w.post("task-places", choice)).status, 200);
  for (const tracker of ["github", "unknown"]) {
    assert.equal((await w.get("task-places?tracker=" + tracker)).status, 400);
    const refused = await w.post("task-places", { ...choice, tracker });
    assert.equal(refused.status, 400);
  }
  assert.equal((await w.post("task-places", { tracker: "asana" })).status, 400);
  assert.deepEqual(chosen, [["asana", "1"]]);
});

test("An agent that the version before started from a report stays as it was", async (t) => {
  const w = await world(t);
  const requestId = uuid(70);
  const agentId = "agent-" + requestId;
  const cwd = join(w.trees, requestId);
  const at = "2026-01-01T10:00:00.000Z";
  const choice = {
    orchestrator: "paseo",
    profile: "auto" as const,
    provider: "claude" as const,
  };
  const files = recordHome();
  await w.restart(() => {
    // It has no task and no pull request, only its project.
    const store = openProjects(w.dbPath);
    const run = { ...choice, requestId, account: "codex", instructions: "Fix" };
    store.reserveGlobal(run, "digest", at);
    store.confirmGlobal(requestId, agentId);
    store.reserve(
      {
        ...{ ...choice, requestId, projectId: w.project.id, agentId },
        ...{ createdAt: at, askedAt: at, status: "started" },
      },
      "digest",
    );
    store.close();
    w.state.agents.push({
      ...{ id: agentId, tool: "paseo", provider: "claude", account: "codex" },
      ...{ title: "Fix the crash", parsableTitle: "", status: "done" },
      ...{ updatedAt: at, cwd, path: cwd, reusable: true, unread: true },
      launchId: requestId,
    });
    w.state.workspaces.push({
      ...{ path: cwd, root: w.root, name: "Report", handle: cwd },
    });
    w.state.answers[agentId] = "Fixed.";
    files.add(files.claude(agentId), claudeLine({ output: 9 }));
    w.services.records = openRecords(diskHere, files.home);
    const [tool] = w.services.orchestrators;
    tool.records = async (ids) =>
      ids.map((id) => ({ agentId: id, provider: "claude", sessions: [id] }));
  });
  await w.observe();
  const shown = async () =>
    (await whole(w)).agents.find((a) => a.id === agentId)!;
  const agent = await shown();
  assert.deepEqual(
    [agent.title, agent.cwd, agent.progress?.kind],
    ["Fix the crash", cwd, "unread"],
  );
  assert.equal((await w.get("answer?id=" + agentId)).body.text, "Fixed.");
  const costs = await w.get("costs/project?project=" + w.project.id);
  assert.equal(costs.status, 200);
  assert.equal(costs.body.periods[0].bots[0].cost.tokens.output, 9);
  const mark = { agentId, updatedAt: agent.updatedAt, finished: true };
  assert.equal((await w.post("finished", mark)).status, 200);
  assert.equal((await shown()).progress?.kind, "finished");
});

test("The services stay after a restart", async (t) => {
  const w = await world(t);
  await saved(w, { tools: ["paseo"] });
  await pause(w, "tasks", true);
  const { services } = await projectOf(w);
  assert.ok(services.tasks.pausedAt);
  await w.restart();
  assert.deepEqual((await projectOf(w)).services, services);
});
