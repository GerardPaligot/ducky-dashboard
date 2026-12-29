import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { globalPrompt } from "../shared/launch.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { type ServicesRequest } from "../shared/schema/services.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { usesTool } from "../shared/services.ts";
import { found, inReview, local } from "./local.fixture.ts";
import {
  automatic,
  noteOf,
  review,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const app = "com.example.app";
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

const projectOf = async (w: World) => (await w.read()).projects![0];

const agentsOf = async (w: World) => (await w.read()).agents.map((a) => a.id);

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
  const before = await w.read();
  await saved(w, { tasks: asana });
  const after = await w.read();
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

test("An app that cannot be read saves nothing", async (t) => {
  const w = await world(t);
  w.services.checkApp = () => Promise.reject(Error("private"));
  const before = (await projectOf(w)).services;
  const { status, body } = await change(w, { app, tools: ["paseo"] });
  assert.equal(status, 502);
  assert.doesNotMatch(body.error, /private/);
  assert.deepEqual((await projectOf(w)).services, before);
  assert.equal((await change(w, { app: "not an app" })).status, 400);
  const checked: string[] = [];
  w.services.checkApp = async (id) => void checked.push(id);
  await saved(w, { app });
  // It is read again only when it changes.
  await saved(w, { app, tools: ["paseo"] });
  assert.deepEqual(checked, [app]);
  assert.equal((await projectOf(w)).services.crashes?.app, app);
  await saved(w);
  assert.equal((await projectOf(w)).services.crashes, undefined);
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
  assert.deepEqual((await w.read()).errors, {});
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
  const [plan] = (await w.read()).plans!.list;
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
  const [plan] = (await w.read()).plans!.list;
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
  w.state.down = ["orca"];
  await w.launch();
  await w.observe();
  const { projects } = await w.read();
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
  await w.read();
  w.state.down = ["orca"];
  await saved(w, { tools: ["paseo"] });
  await w.observe();
  const { projects } = await w.read();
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

test("An agent about a crash starts in the project of the crash", async (t) => {
  const w = await world(t);
  const other = await w.addProject();
  const request: GlobalRequest = {
    ...{ requestId: uuid(70), orchestrator: "paseo", profile: "auto" },
    ...{ provider: "codex", account: "codex", instructions: "Fix the crash." },
  };
  const places: string[] = [];
  const [tool] = w.services.orchestrators;
  const { launch } = tool;
  tool.launch = (source, ...rest) => {
    places.push(source.root);
    return launch(source, ...rest);
  };
  const run = { ...request, type: "start", prompt: globalPrompt(request) };
  assert.equal(
    (await w.post("action", { ...run, projectId: "unknown" })).status,
    404,
  );
  const { status, body } = await w.post("action", {
    ...{ ...run, projectId: other.id },
  });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(places, [other.sourceId]);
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
