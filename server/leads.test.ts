import "../testing/setup.ts";
import { leadWorld, step, task, leadBot } from "./roadmaps.fixture.ts";
import { uuid } from "./workflows.fixture.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { firstLimits } from "../shared/limits.ts";
import { leadBlanks, leadJob } from "../shared/chat.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { describe } from "./leads.ts";
import { createDucky } from "./server.ts";
import { withServices } from "../shared/services.ts";

test("The conversation gets a key that the page never shows", async (t) => {
  const l = await leadWorld(t);
  assert.ok(l.conversation.prompt.includes(leadBlanks.key));
  assert.ok(!l.given.includes(leadBlanks.key));
  assert.ok(l.given.includes(l.w.page().origin + "/api/lead"));
  assert.ok(l.key.length > 40);
  assert.ok(!JSON.stringify(await l.w.read()).includes(l.key));
  const db = new DatabaseSync(l.w.dbPath);
  for (const { name } of db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all())
    assert.ok(
      !JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()).includes(
        l.key,
      ),
      String(name),
    );
  db.close();
});

test("The key opens only the state of its project and a proposal", async (t) => {
  const l = await leadWorld(t);
  const { origin, csrf } = l.w.page();
  assert.equal((await l.propose([step(1)])).status, 200);
  const { id, version } = (await l.proposed())!;
  // Also with what the page has.
  const page = { origin, "x-ducky-token": csrf };
  const { routes } = createDucky(l.w.services);
  const others = routes.filter((r) => r.path !== "/api/lead");
  assert.ok(others.length > 30);
  for (const { method, path } of others) {
    const sample = path.replace(/:\w+/, id);
    const { status, body } = await l.ask(
      method as "GET",
      method === "GET" ? undefined : { type: "approve", id, version },
      page,
      sample,
    );
    // They take a key too, but only the one of a look, of a final check or of what
    // the reviews teach.
    if (
      /^\/api\/(blocked|branch|check|comparison|compass\/agent|design-check|end|fixes|garden\/agent|judge|lesson|own-bots\/agent|review|review-choice|split|talk)(\/|$)/.test(
        path,
      )
    ) {
      assert.equal(status, 401);
      continue;
    }
    assert.equal(status, 403, method + " " + path);
    assert.match(body.error, /^This key can only read its project/);
  }
  assert.equal((await l.proposed())!.state.kind, "proposed");
  // Without its key, the page token does not open its way either.
  const none = await l.ask("GET", undefined, { ...page, authorization: "" });
  assert.equal(none.status, 401);
  const wrong = { authorization: "Bearer " + "x".repeat(43) };
  assert.equal((await l.ask("GET", undefined, wrong)).status, 401);
  assert.equal((await l.ask("POST", { steps: [] }, wrong)).status, 401);
  assert.equal(
    (await l.ask("POST", {}, { "content-type": "text/plain" })).status,
    415,
  );
});

test("The key ends with its conversation", async (t) => {
  const l = await leadWorld(t);
  const read = async () => (await l.ask("GET")).status;
  assert.equal(await read(), 200);
  await l.w.restart();
  assert.equal(await read(), 200);
  const { agents } = l.w.state;
  const mine = agents.findIndex((a) => a.id === l.w.agent(l.conversation.id));
  const [agent] = agents.splice(mine, 1);
  l.w.pass(10);
  await l.w.observe();
  assert.equal(await read(), 401);
  agents.push(agent);
  await l.w.observe();
  assert.equal(await read(), 200);
  // Another kind for the teammate.
  await l.ok("bots", {
    type: "save",
    bots: [{ ...l.bot, kind: "assistant" }],
  });
  assert.equal(await read(), 401);
  await l.ok("bots", { type: "save", bots: [l.bot] });
  assert.equal(await read(), 200);
  const { id, projectId } = l.conversation;
  await l.ok("chats", { type: "unlink", id, projectId });
  assert.equal(await read(), 401);
  assert.equal((await l.propose([step(1)])).status, 401);
});

test("A project has one conversation that leads its work", async (t) => {
  const l = await leadWorld(t);
  const second = { ...l.bot, id: uuid(21), name: "Second" };
  await l.ok("bots", { type: "save", bots: [second] });
  const bot = { id: second.id, instructions: second.instructions };
  const refused = await l.w.post("chats", l.talk({ bot }));
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, /already has a conversation that leads/);
  // A new one takes the place of the first, and so does its key.
  const { id } = l.conversation;
  await l.ok("chats", l.talk({ replaces: id }));
  assert.equal((await l.ask("GET")).status, 401);
  const key = /Bearer (\S+?)"/.exec(l.w.state.started.at(-1)!.prompt)![1];
  const authorization = "Bearer " + key;
  assert.equal((await l.ask("GET", undefined, { authorization })).status, 200);
});

test("An agent that Ducky did not start cannot lead", async (t) => {
  const l = await leadWorld(t);
  const { id, projectId } = l.conversation;
  await l.ok("chats", { type: "unlink", id, projectId });
  const { status, body } = await l.w.post("chats", {
    ...{ type: "link", id: crypto.randomUUID(), projectId },
    ...{ agentId: l.w.agent(id), botId: leadBot },
  });
  assert.equal(status, 409);
  assert.match(body.error, /key of its own/);
});

test("The lead starts no work by another way", async (t) => {
  const l = await leadWorld(t);
  const { status } = await l.w.post("launch", {
    ...l.w.approved({
      profile: leadJob,
      bot: { id: leadBot, instructions: l.bot.instructions },
    }),
    workflow: undefined,
  });
  assert.equal(status, 400);
});

test("The state says what it holds, when it was read and what is missing", async (t) => {
  const l = await leadWorld(t);
  const { w } = l;
  // The owner started it with a click, so it takes no place.
  const request = await l.busy(1);
  await w.observe();
  const { status, body } = await l.ask("GET");
  assert.equal(status, 200);
  assert.ok(Date.parse(body.readAt) <= Date.now());
  assert.deepEqual(
    body.tasks.map((t: { id: string }) => t.id),
    [1, 2, 3, 4, 5, 6].map(task),
  );
  assert.deepEqual(
    body.agents.map((a: Record<string, unknown>) => [
      ...[a.id, a.state, a.teammate, a.does, a.taskIds],
    ]),
    [
      [
        ...[w.agent(request.requestId), "running", "Bot 1"],
        ...["Write the code", [task(1)]],
      ],
    ],
  );
  assert.deepEqual(body.places, {
    ...{ paused: false, free: 3, plansThatYouCanAdd: 5 },
    atTheSameTime: { onThisMac: 3, inThisProject: "the same" },
  });
  w.state.down = ["orca"];
  w.pass(5);
  await w.observe();
  const later = (await l.ask("GET")).body;
  assert.ok(
    later.notRead.some((n: string) => n.startsWith("Orca did not answer")),
  );
  assert.equal(later.places.free, "unknown");
});

test("The state says what each teammate does in a step and in a planned agent", async (t) => {
  const l = await leadWorld(t);
  await l.propose([step(1), step(2, { use: "investigator" })]);
  const { requestId } = await l.busy(3);
  await l.w.observe();
  await l.ok("plans", {
    type: "create",
    request: { ...l.w.approved({ taskId: task(4) }), workflow: undefined },
    condition: { type: "agent", id: l.w.agent(requestId) },
  });
  const { body } = await l.ask("GET");
  const work = ({ use, does }: { use: string; does: string }) => [use, does];
  assert.deepEqual(body.proposals[0].steps.map(work), [
    ["auto", "Write the code"],
    ["investigator", "Find a cause"],
  ]);
  assert.deepEqual(body.plannedAgents.map(work), [["auto", "Write the code"]]);
});

test("The state holds nothing of another project, and no account, address or key", () => {
  const link = (n: number, repository: string) =>
    withServices({
      ...{ id: uuid(n), name: n === 1 ? "App" : "OTHER", repository },
      ...{ sourceId: "/folder-" + n, workspaceId: "/folder-" + n },
      ...{ workspaceName: "Main", tasks: { tracker: "github" as const } },
    });
  const projects = [link(1, "example/app"), link(2, "example/other")];
  const issue = (repository: string, n: number, title: string) => ({
    ...{ id: `${repository}#${n}`, title, url: "" },
  });
  const agent = (id: string, title: string) => ({
    ...{ id, title, parsableTitle: "", orchestrator: "paseo" as const },
    ...{ provider: "codex", account: "ACCOUNT", status: "running" as const },
    ...{ updatedAt: "2026-01-01T00:00:00Z" },
  });
  const pull = (repository: string, n: number, title: string) => ({
    ...{ number: n, title, branch: "work", baseRefName: "main" },
    url: `https://github.com/${repository}/pull/${n}`,
    ...{ review: "unknown" as const, draft: false, author: "ACCOUNT" },
  });
  const launch = (id: string, project: number, taskId: string) => ({
    ...{ requestId: uuid(50 + project), projectId: uuid(project), taskId },
    ...{ profile: "auto", orchestrator: "paseo", provider: "codex" },
    ...{ account: "ACCOUNT", agentId: id, status: "started" },
    createdAt: "2026-01-01T00:00:00Z",
  });
  const data = {
    projects,
    csrf: "KEY",
    errors: { asana: "ACCOUNT cannot read this" },
    tasks: [
      {
        ...issue("example/app", 1, "Ask person@example.com about it"),
        relations: {
          blockedBy: {
            tasks: [issue("example/other", 5, "OTHER blocks")],
            unchecked: 0,
          },
          blocking: { tasks: [], unchecked: 2 },
        },
        assignee: "ACCOUNT",
      },
      issue("example/other", 5, "OTHER task"),
    ],
    prs: [
      pull("example/app", 7, "Change"),
      pull("example/other", 8, "OTHER change"),
    ],
    agents: [
      agent("one", "Work"),
      agent("two", "OTHER work"),
      agent("three", "OTHER work without a launch"),
    ],
    assignments: [
      launch("one", 1, "example/app#1"),
      launch("two", 2, "example/other#5"),
    ],
    bots: [
      {
        ...{ id: uuid(5), sourceId: "/folder-2", name: "OTHER bot" },
        ...{ picture: "cat", kind: "implementer", comments: false },
        settings: { orchestrator: "paseo", account: "ACCOUNT" },
        instructions: "OTHER",
      },
    ],
  } as unknown as Snapshot;
  const text = JSON.stringify(
    describe(data, projects[0], {
      ...{ limits: firstLimits, planned: 0, readAt: "2026-01-01T00:00:00Z" },
    }),
  );
  assert.doesNotMatch(text, /OTHER|ACCOUNT|KEY|person@|folder-/);
  const state = JSON.parse(text);
  assert.equal(state.tasks.length, 1);
  assert.deepEqual(state.tasks[0].blockedBy.tasks, [
    { title: "A task outside of this project" },
  ]);
  assert.equal(state.tasks[0].blocking.notRead, 2);
  assert.deepEqual(
    [state.agents.length, state.pullRequests.length, state.places.free],
    [1, 1, "unknown"],
  );
});

test("A refusal says nothing about the work of another project", async (t) => {
  const l = await leadWorld(t);
  const { w } = l;
  const projectId = uuid(77);
  const requestId = uuid(88);
  w.sql(
    "INSERT INTO projects (id,sourceId,taskSource,workspaceId,name,workspaceName,repository) VALUES (?,?,?,?,?,?,?)",
    ...[projectId, w.root, "asana:project:9", w.root + "/other"],
    ...["OTHER", "OTHER", "example/app"],
  );
  l.tasks.set("123456", { id: "123456", title: "OTHER task", url: "" });
  w.state.agents.push({
    ...w.state.agents[0],
    ...{ id: "other", title: "OTHER work", status: "running" },
    launchId: requestId,
  });
  const record = {
    ...{ requestId, projectId, taskId: "123456", profile: "auto" },
    ...{ orchestrator: "paseo", provider: "codex", agentId: "other" },
    ...{ workspaceId: w.root, status: "started" },
    createdAt: new Date().toISOString(),
  };
  w.sql(
    "INSERT INTO assignments VALUES (?,?,?,?)",
    ...[requestId, projectId, "digest", JSON.stringify(record)],
  );
  await l.look();
  const { status, body } = await l.propose([step(1, { taskId: "123456" })]);
  assert.equal(status, 409);
  assert.doesNotMatch(JSON.stringify(body), /OTHER/);
  // An agent planned in this project can wait for a task of another one.
  await l.ok("plans", {
    type: "create",
    request: { ...w.approved({ taskId: task(4) }), workflow: undefined },
    condition: { type: "task", id: "123456" },
  });
  const state = (await l.ask("GET")).body;
  assert.equal(state.plannedAgents.length, 1);
  assert.doesNotMatch(JSON.stringify(state), /OTHER/);
});

test("The state says how many agents the limits of the owner still allow", async (t) => {
  const l = await leadWorld(t);
  const free = async () => (await l.ask("GET")).body.places.free;
  const { root: sourceId } = l.w;
  await l.run([step(1)]);
  await l.ok("limits", { type: "mac", running: "none" });
  assert.equal(await free(), "no limit");
  await l.ok("limits", { type: "project", sourceId, running: 2 });
  assert.equal(await free(), 1);
  await l.ok("limits", { type: "mac", running: 1 });
  assert.equal(await free(), 0);
});

test("The state says which task is from outside, and if the owner confirmed it", () => {
  const project = withServices({
    ...{ id: uuid(1), name: "App", repository: "example/app" },
    ...{ sourceId: "/app", workspaceId: "/app", workspaceName: "Main" },
    tasks: { tracker: "github" },
  });
  const issue = (n: number, more: object) => ({
    ...{ id: "example/app#" + n, title: "Task " + n, url: "", ...more },
  });
  const outside = { author: "eve", outside: {} };
  const data: Snapshot = {
    ...{ agents: [], errors: {}, prs: [], projects: [project] },
    tasks: [issue(1, outside), issue(2, outside), issue(3, {})],
    outside: {
      asked: [],
      confirmed: [
        {
          ...{ taskId: "example/app#2", title: "Task 2" },
          confirmedAt: "2026-01-01T00:00:00Z",
        },
      ],
    },
  };
  const { tasks } = JSON.parse(
    JSON.stringify(
      describe(data, project, {
        ...{ limits: firstLimits, planned: 0, readAt: "2026-01-01T00:00:00Z" },
      }),
    ),
  );
  assert.deepEqual(
    tasks.map((t: { fromOutside?: object }) => t.fromOutside),
    [
      { author: "eve", confirmed: false },
      { author: "eve", confirmed: true },
      undefined,
    ],
  );
});
