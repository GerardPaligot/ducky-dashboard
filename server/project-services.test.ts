import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { globalPrompt } from "../shared/launch.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { type ServicesRequest } from "../shared/schema/services.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { usesTool } from "../shared/services.ts";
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
  w.services.getAsanaProject = async () => ({
    ...{ id: asana.id, asanaKind: asana.kind, name: "Plans" },
  });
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
