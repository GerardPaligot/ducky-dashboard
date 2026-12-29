import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { renameSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { kindFor } from "../shared/schema/kinds.ts";
import { chatJob } from "../shared/chat.ts";
import { launchPrompt } from "../shared/launch.ts";
import {
  type AgentCost,
  type CostPeriod,
  projectCosts,
  type ProjectCosts,
  taskCosts,
  type TaskCosts,
} from "../shared/schema/costs.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { results } from "../shared/schema/results.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { approval, approving, readers } from "./designs.fixture.ts";
import { answer, checkers, checking, merge } from "./final.fixture.ts";
import { type FoundRecord } from "./orchestrators/index.ts";
import { claudeLine, recordHome } from "./records.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { openRecords, type Records } from "./records.ts";
import { openCosts } from "./storage/costs.ts";
import {
  byHand,
  lead,
  taskId,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const million = 1_000_000;

// A project whose tool says where the records of its agents are. A million tokens of the
// output cost $5.
async function counting(
  w: Pick<World, "get" | "project" | "restart" | "services" | "tool">,
) {
  const f = recordHome();
  const state = {
    // By the ID of the agent. Its conversation has the same ID.
    known: new Map<string, { parentId?: string }>(),
    broken: false,
    // Those that the tool knows, and not where their conversation is.
    unread: new Set<string>(),
  };
  const tool = w.services.orchestrators.find((o) => o.id === w.tool)!;
  tool.records = async (ids) => {
    if (state.broken) throw Error("private");
    const wanted = new Set(ids);
    for (const id of wanted)
      for (const [child, { parentId }] of state.known)
        if (parentId === id) wanted.add(child);
    return [...wanted].flatMap((agentId): FoundRecord[] => {
      const found = state.known.get(agentId);
      if (found && state.unread.has(agentId))
        return [{ agentId, unread: true }];
      return found
        ? [{ agentId, provider: "claude", sessions: [agentId], ...found }]
        : [];
    });
  };
  w.services.records = openRecords(f.home);
  await w.restart();
  const read = async (path: string) => {
    const { status, body } = await w.get("costs/" + path);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  return {
    f,
    state,
    // The agent writes a message that costs this many dollars.
    spend(
      agentId: string,
      dollars: number,
      {
        inside,
        ...more
      }: Parameters<typeof claudeLine>[0] & {
        inside?: string;
      } = {},
    ) {
      if (!state.known.has(agentId)) state.known.set(agentId, {});
      f.add(
        f.claude(agentId, inside),
        claudeLine({ output: (dollars / 5) * million, ...more }),
      );
    },
    task: async (id = taskId): Promise<TaskCosts> =>
      taskCosts.parse(
        await read(
          `task?project=${w.project.id}&task=${encodeURIComponent(id)}`,
        ),
      ),
    project: async (id = w.project.id): Promise<ProjectCosts> =>
      projectCosts.parse(await read("project?project=" + id)),
  };
}

async function start(t: TestContext, settings?: Partial<Workflow>) {
  const w = await world(t, settings);
  return { w, c: await counting(w) };
}

// Without a workflow, so an agent works alone.
const alone = (w: World, more: Parameters<World["approved"]>[0] = {}) =>
  w.launch({ ...w.approved(more), workflow: undefined });

const amounts = (agents: AgentCost[]) =>
  agents.map((a) => [a.agentId, a.cost?.amount]);

const amount = (period: CostPeriod) => period.total.amount;

// Asks an agent to work again, on another task.
async function reuse(w: World, existingAgentId: string, taskId: string) {
  w.pass(1);
  const request = w.approved({ taskId, existingAgentId, account: undefined });
  const prompt = launchPrompt(request, await w.read());
  await w.launch({ ...request, prompt, workflow: undefined });
  w.pass(1);
}

test("A task has a line for each agent, with those that it started itself", async (t) => {
  const { w, c } = await start(t);
  const first = w.agent((await alone(w)).requestId);
  const second = w.agent((await alone(w, { bot: undefined })).requestId);
  c.spend(first, 1);
  c.spend(first, 2, { inside: "agent-x" });
  c.spend(first, 2, { inside: "agent-x", model: "claude-haiku-4-5-20251001" });
  c.spend(first, 3, { inside: "agent-y" });
  c.spend(second, 9);
  const { agents, total } = await c.task();
  assert.deepEqual(amounts(agents), [
    [second, 9],
    [first, 8],
  ]);
  assert.deepEqual([total.amount, total.partial], [17, undefined]);
  assert.equal(total.tokens.output, (17 / 5) * million);
  const [{ botId: none, steps }, { botId, models, started }] = agents;
  assert.deepEqual(
    [none, steps, botId, started],
    [...[undefined, ["auto"], uuid(1), 2]],
  );
  assert.deepEqual(models, ["claude-haiku-4-5", "claude-haiku-4-5-20251001"]);
});

test("A message that is written several times counts once, with its last numbers", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 1, { id: "m1" });
  assert.equal((await c.task()).total.amount, 1);
  c.spend(agent, 2, { id: "m1" });
  c.spend(agent, 3, { id: "m1" });
  assert.equal((await c.task()).total.amount, 3);
  assert.equal((await c.task()).total.amount, 3);
});

test("The cost of an agent that works is current at each request", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 1);
  assert.equal((await c.task()).total.amount, 1);
  c.spend(agent, 1);
  assert.equal((await c.task()).total.amount, 2);
});

test("A cost stays after the agent, its record and Ducky stopped", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 4);
  await c.task();
  c.f.remove(c.f.claude(agent));
  assert.deepEqual((await c.task()).total.partial, undefined);
  c.state.known.clear();
  w.state.agents.length = 0;
  await w.restart();
  const { agents, total } = await c.task();
  assert.deepEqual(amounts(agents), [[agent, 4]]);
  assert.equal(total.partial, undefined);
});

test("A record that is cut keeps what was read, and counts nothing twice", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 1, { id: "m1" });
  c.spend(agent, 2, { id: "m2" });
  await c.task();
  c.f.replace(c.f.claude(agent), claudeLine({ id: "m1", output: million / 5 }));
  assert.equal((await c.task()).total.amount, 3);
});

test("An agent whose record cannot be read is unknown, never 0", async (t) => {
  const { w, c } = await start(t);
  const known = w.agent((await alone(w)).requestId);
  const lost = w.agent((await alone(w)).requestId);
  const without = w.agent((await alone(w)).requestId);
  c.spend(known, 1);
  // Its tool names a conversation that has no file.
  c.state.known.set(lost, {});
  const { agents, total } = await c.task();
  assert.deepEqual(
    agents.map((a) => [a.agentId, a.cost?.amount]).sort(),
    [
      [known, 1],
      [lost, undefined],
      [without, undefined],
    ].sort(),
  );
  assert.deepEqual([total.amount, total.partial], [1, true]);
  const { periods } = await c.project();
  assert.deepEqual([amount(periods[0]), periods[0].total.partial], [1, true]);
});

test("A tool that does not answer leaves what was known, which is not complete", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 1);
  await c.task();
  c.state.broken = true;
  c.spend(agent, 1);
  const total = async () => {
    const { amount, partial } = (await c.task()).total;
    return [amount, partial];
  };
  assert.deepEqual(await total(), [1, true]);
  await w.observe();
  c.state.broken = false;
  assert.deepEqual(await total(), [2, undefined]);
  // One that is gone used all that it ever will.
  c.state.known.clear();
  await total();
  c.state.broken = true;
  assert.deepEqual(await total(), [2, undefined]);
});

test("An agent that its tool knows and cannot locate is not complete, and never 0", async (t) => {
  const { w, c } = await start(t);
  const request = await alone(w);
  const agent = w.agent(request.requestId);
  c.state.known.set("child", { parentId: agent });
  c.spend(agent, 5);
  c.spend("child", 1);
  await c.task();
  w.write(request);
  await reuse(w, agent, "example/app#2");
  c.spend(agent, 7);
  c.state.unread = new Set([agent, "child"]);
  const { total } = await c.task();
  assert.deepEqual([total.amount, total.partial], [6, true]);
  const second = await c.task("example/app#2");
  assert.equal(second.total.partial, true);
  assert.equal(second.total.amount, undefined);
  c.state.unread.clear();
  assert.deepEqual((await c.task("example/app#2")).total.amount, 7);
  assert.equal((await c.task()).total.partial, undefined);
});

test("A part that could not be saved is not lost, also when its file is still read", async (t) => {
  const { w, c } = await start(t);
  const slow = w.agent((await alone(w)).requestId);
  const other = w.agent((await alone(w)).requestId);
  for (const agent of [slow, other]) c.spend(agent, 0);
  const dollar = (id: string) => ({
    ...{ id, model: "claude-haiku-4-5", at: new Date().toISOString() },
    ...{ input: 0, output: million / 5, cacheRead: 0, cacheWrite: 0 },
    cacheWriteLong: 0,
  });
  const began = Promise.withResolvers<void>();
  const failed = Promise.withResolvers<void>();
  const read = t.mock.method(w.services.records!, "read", (async (
    { key },
    _,
    save,
  ) => {
    if (key === slow) {
      save([dollar("first")], { offset: 1 });
      began.resolve();
      await failed.promise;
      return save([dollar("second")], { offset: 2 });
    }
    await began.promise;
    const writer = new DatabaseSync(w.dbPath);
    writer.exec("BEGIN IMMEDIATE");
    try {
      const many = Array.from({ length: 2000 }, () => dollar("same"));
      assert.throws(() => save(many, { offset: 1 }));
    } finally {
      writer.exec("ROLLBACK");
      writer.close();
      failed.resolve();
    }
  }) satisfies Records["read"]);
  const { agents } = await c.task();
  assert.equal(read.mock.callCount(), 2);
  assert.equal(agents.find((a) => a.agentId === slow)!.cost?.amount, 2);
});

test("A folder of records that cannot be listed leaves what was known, which is not complete", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 1);
  await c.task();
  c.spend(agent, 1);
  const root = join(c.f.home, ".claude/projects");
  renameSync(root, root + "-kept");
  // A link to itself cannot be listed, whoever runs this.
  symlinkSync(root, root);
  const total = async () => {
    const { amount, partial } = (await c.task()).total;
    return [amount, partial];
  };
  assert.deepEqual(await total(), [1, true]);
  rmSync(root);
  renameSync(root + "-kept", root);
  assert.deepEqual(await total(), [2, undefined]);
});

test("Without the records, every cost is unknown", async (t) => {
  const w = await world(t);
  await alone(w);
  const { body } = await w.get(
    `costs/task?project=${w.project.id}&task=${encodeURIComponent(taskId)}`,
  );
  const { agents, total } = taskCosts.parse(body);
  assert.equal(agents.length, 1);
  assert.equal(agents[0].cost, undefined);
  assert.deepEqual([total.amount, total.partial], [undefined, true]);
});

test("A record with another format makes the agent unknown", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.state.known.set(agent, {});
  const other = claudeLine({ output: 5 }).replaceAll("output_tokens", "out");
  c.f.add(c.f.claude(agent), other);
  assert.equal((await c.task()).agents[0].cost, undefined);
  // What it can read then counts, and the total says that something is missing.
  c.spend(agent, 1);
  const { total } = await c.task();
  assert.deepEqual([total.amount, total.partial], [1, true]);
});

test("A model without a price shows its tokens, and the total is not complete", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 5, { model: "sample-1" });
  const { agents, total } = await c.task();
  assert.deepEqual(agents[0].cost, {
    tokens: { input: 0, output: million, cacheRead: 0, cacheWrite: 0 },
    partial: true,
  });
  assert.deepEqual(total, agents[0].cost);
});

test("An agent that another task uses again counts once, in each for its part", async (t) => {
  const { w, c } = await start(t);
  const request = await alone(w);
  const agent = w.agent(request.requestId);
  c.spend(agent, 1);
  c.spend(agent, 1, { inside: "agent-x" });
  w.write(request);
  await reuse(w, agent, "example/app#2");
  c.spend(agent, 5);
  c.spend(agent, 2, { inside: "agent-y" });
  const first = await c.task();
  const second = await c.task("example/app#2");
  assert.deepEqual([first.total.amount, first.agents[0].started], [2, 1]);
  assert.deepEqual([second.total.amount, second.agents[0].started], [7, 1]);
  const [week] = (await c.project()).periods;
  assert.equal(amount(week), 9);
  assert.deepEqual(
    week.tasks.map((task) => [task.taskId, task.cost.amount]),
    [
      ["example/app#2", 7],
      [taskId, 2],
    ],
  );
});

test("What an agent did before Ducky used it does not count", async (t) => {
  const { w, c } = await start(t);
  w.state.agents.push({
    ...{ id: "earlier", tool: w.tool, provider: "codex", title: "Earlier" },
    ...{ parsableTitle: "", status: "done", reusable: true, unread: false },
    ...{ updatedAt: new Date().toISOString(), cwd: w.root, path: w.root },
  });
  c.spend("earlier", 100);
  await reuse(w, "earlier", taskId);
  c.spend("earlier", 1);
  assert.equal((await c.task()).total.amount, 1);
});

test("An agent that another one started in its tool is in the line of that one", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 1);
  c.state.known.set("child", { parentId: agent });
  c.spend("child", 2);
  c.spend("child", 3, { inside: "agent-x" });
  c.state.known.set("grandchild", { parentId: "child" });
  c.spend("grandchild", 4);
  const { agents } = await c.task();
  assert.deepEqual(amounts(agents), [[agent, 10]]);
  assert.equal(agents[0].started, 3);
  // Once Ducky uses it, it has its own line for what follows.
  w.state.agents.push({
    ...{ id: "child", tool: w.tool, provider: "codex", title: "Child" },
    ...{ parsableTitle: "", status: "done", reusable: true, unread: false },
    ...{ updatedAt: new Date().toISOString(), cwd: w.root, path: w.root },
  });
  await reuse(w, "child", "example/app#2");
  c.spend("child", 20);
  assert.equal((await c.task()).total.amount, 10);
  assert.equal((await c.task("example/app#2")).total.amount, 20);
});

test("The request to publish is a step of the same agent, and counts once", async (t) => {
  const { w, c } = await start(t, { openPR: true });
  const request = await w.launch();
  const agent = w.agent(request.requestId);
  c.spend(agent, 1);
  w.write(request);
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  w.pass(1);
  c.spend(agent, 2);
  const { agents, total } = await c.task();
  assert.deepEqual([agents.length, total.amount], [1, 3]);
  assert.deepEqual(agents[0].steps, ["auto", "publish"]);
  const [week] = (await c.project()).periods;
  assert.deepEqual(
    // The message goes on with the launch, so its bot worked once.
    week.bots.map((b) => [b.botId, b.cost.amount, b.times]),
    [[uuid(1), 3, 1]],
  );
});

test("Two steps that were sent at the same time count once", async (t) => {
  const { w, c } = await start(t, { openPR: true });
  const request = await w.launch();
  const agent = w.agent(request.requestId);
  w.write(request);
  await w.observe();
  // The same message is also the first one of another step.
  w.sql(
    `INSERT INTO publications SELECT ?, agentId, 'later', digest,
      json_set(record, '$.requestId', ?) FROM publications`,
    ...[uuid(90), uuid(90)],
  );
  w.pass(1);
  c.spend(agent, 2);
  const { agents, total } = await c.task();
  assert.deepEqual([agents.length, total.amount], [1, 2]);
  assert.equal(amount((await c.project()).periods[0]), 2);
});

test("A launch from a pull request is in the task of that pull request", async (t) => {
  const { w, c } = await start(t, { openPR: true });
  await w.reviewing();
  const { requestId } = await byHand(w, "ci-fixer");
  c.spend(w.agent(requestId), 3);
  const { agents } = await c.task();
  const line = agents.find((a) => a.agentId === w.agent(requestId))!;
  assert.deepEqual([line.steps, line.cost?.amount], [["ci-fixer"], 3]);
});

test("The final check is a step of its task, and its merge gives the average", async (t) => {
  const w = await checking(t);
  const c = await counting(w);
  const author = w.agent(w.request.requestId);
  const checker = w.agent(checkers(w)[0].requestId);
  c.spend(author, 4);
  c.spend(checker, 2);
  const { agents } = await c.task();
  assert.deepEqual(
    agents.map((a) => [a.botId, a.steps, a.cost?.amount]),
    [
      [uuid(1), ["auto"], 4],
      [lead, ["task-lead", "final-checker"], 2],
    ],
  );
  assert.equal((await c.project()).periods[0].merged.count, 0);
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  await w.observe();
  const { merged, periods } = await c.project();
  assert.deepEqual(
    merged.map((m) => [m.taskId, m.cost.amount]),
    [[taskId, 6]],
  );
  assert.deepEqual(periods[0].merged, { count: 1, average: 6 });
});

test("The average of a merged task has its whole cost, by the days of its merge", async (t) => {
  const { w, c } = await start(t, { openPR: true, review: undefined });
  const request = await w.launch();
  const agent = w.agent(request.requestId);
  c.spend(agent, 10);
  w.write(request);
  w.openPull(request);
  w.state.listed = true;
  await w.observe();
  w.pass(10 * 24 * 60);
  c.spend(agent, 2);
  w.state.pullState = "MERGED";
  await w.observe();
  await w.observe();
  const [week, month] = (await c.project()).periods;
  assert.deepEqual([week.days, amount(week)], [7, 2]);
  assert.deepEqual([month.days, amount(month)], [30, 12]);
  for (const { designs, merged } of [week, month]) {
    assert.deepEqual(merged, { count: 1, average: 12 });
    assert.deepEqual(designs.without, merged);
    assert.equal(designs.with.count, 0);
  }
  w.pass(8 * 24 * 60);
  const later = (await c.project()).periods;
  assert.deepEqual(
    later.map((p) => p.merged.count),
    [0, 1, 1, 1],
  );
  // The merge was in the 7 days before these.
  assert.deepEqual(
    later.map((p) => p.before?.merged.count),
    [1, 0, 0, undefined],
  );
});

test("A merged task that followed a design has the cost of all of it, apart from the others", async (t) => {
  const s = await approving(t, { settings: { review: undefined } });
  const c = await counting(s);
  await s.reading();
  await s.answer(approval);
  await s.observe();
  await s.observe();
  c.spend(s.agent(s.ids.design), 5);
  c.spend(s.agent(readers(s)[0].requestId), 1);
  c.spend(s.agent(s.ids.build), 2);
  // Nothing was merged yet.
  const none = { count: 0 };
  assert.deepEqual((await c.project()).periods[0].designs, {
    ...{ with: none, without: none },
  });
  memory.commit(s.tree, "Build");
  s.end(s.agent(s.ids.build));
  await s.observe();
  s.end(s.agent(s.ids.build));
  s.openPull({ requestId: s.ids.build } as ApprovedLaunch);
  s.state.listed = true;
  await s.observe();
  s.state.pullState = "MERGED";
  await s.observe();
  await s.observe();
  const [{ designs, merged }] = (await c.project()).periods;
  assert.deepEqual(merged, { count: 1, average: 8 });
  assert.deepEqual(designs, { with: merged, without: none });
});

test("A merge without a workflow is noted for the task that its pull request had while it was open", async (t) => {
  for (const linked of [true, false]) {
    const { w, c } = await start(t);
    const request = await alone(w);
    c.spend(w.agent(request.requestId), 3);
    w.write(request);
    // Its description has the link, or only its agent says the task.
    w.openPull(request, linked ? { taskIds: [taskId] } : {});
    w.state.listed = true;
    if (linked) w.state.agents.length = 0;
    await w.observe();
    // The agent can be gone before the merge.
    w.state.agents.length = 0;
    await w.observe();
    await w.restart();
    w.state.pullState = "MERGED";
    await w.observe();
    await w.observe();
    const { merged, periods } = await c.project();
    assert.deepEqual(
      merged.map((m) => [m.taskId, m.cost.amount]),
      [[taskId, 3]],
      `linked: ${linked}`,
    );
    assert.deepEqual(periods[0].merged, { count: 1, average: 3 });
    t.mock.timers.reset();
  }
});

test("A merge ends only the task of its pull request, not the others of its agent", async (t) => {
  const { w, c } = await start(t);
  const request = await alone(w);
  const agent = w.agent(request.requestId);
  c.spend(agent, 3);
  w.write(request);
  await reuse(w, agent, "example/app#2");
  c.spend(agent, 5);
  w.end(agent);
  w.openPull(request, { taskIds: [taskId] });
  w.state.listed = true;
  await w.observe();
  w.state.pullState = "MERGED";
  await w.observe();
  await w.observe();
  const { merged, periods } = await c.project();
  assert.deepEqual(
    merged.map((m) => [m.taskId, m.cost.amount]),
    [[taskId, 3]],
  );
  assert.deepEqual(periods[0].merged, { count: 1, average: 3 });
});

test("A task that was completed with a pull request before Ducky noted merges is merged", async (t) => {
  const { w, c } = await start(t, { openPR: true, review: undefined });
  const request = await w.launch();
  c.spend(w.agent(request.requestId), 3);
  w.write(request);
  w.openPull(request);
  await w.observe();
  await byHand(w, "ci-fixer");
  // Never the ones without a pull request, or closed for another reason.
  const other = await w.launch(w.approved({ taskId: "example/app#2" }));
  c.spend(w.agent(other.requestId), 5);
  const { readProjectSources: before } = w.services;
  w.services.readProjectSources = async (...asked) => {
    const data = await before(...asked);
    return {
      ...data,
      tasks: data.tasks.map((task) => ({ ...task, completed: true })),
    };
  };
  await w.restart();
  const { merged, periods } = await c.project();
  assert.deepEqual(
    merged.map((m) => [m.taskId, m.cost.amount]),
    [[taskId, 3]],
  );
  // Nobody knows what its second agent used, so the average can be too low.
  assert.deepEqual(periods[0].merged, { count: 1, average: 3, partial: true });
});

test("A conversation of the project is in no task, and has its own line", async (t) => {
  const { w, c } = await start(t);
  c.spend(w.agent((await alone(w)).requestId), 1);
  assert.equal((await c.project()).periods[0].chats, undefined);
  w.state.agents.push({
    ...{ id: "talk", tool: w.tool, provider: "codex", title: "Talk" },
    ...{ parsableTitle: "", status: "done", reusable: true, unread: false },
    ...{ updatedAt: new Date().toISOString(), cwd: w.root, path: w.root },
  });
  c.spend("talk", 100);
  w.pass(1);
  const linked = await w.post("chats", {
    ...{ type: "link", id: uuid(70), projectId: w.project.id },
    agentId: "talk",
  });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  await w.observe();
  w.pass(1);
  c.spend("talk", 6);
  const [week] = (await c.project()).periods;
  assert.deepEqual([week.chats?.amount, amount(week)], [6, 7]);
  assert.deepEqual(
    week.tasks.map((task) => task.cost.amount),
    [1],
  );
  assert.equal((await c.task()).total.amount, 1);
});

test("A conversation counts for the teammate that it had then, and for none once it is unlinked", async (t) => {
  const { w, c } = await start(t);
  w.state.agents.push({
    ...{ id: "talk", tool: w.tool, provider: "codex", title: "Talk" },
    ...{ parsableTitle: "", status: "done", reusable: true, unread: false },
    ...{ updatedAt: new Date().toISOString(), cwd: w.root, path: w.root },
  });
  const teammate = (n: number) => ({
    ...{ ...w.bots[0], id: uuid(n), name: "Teammate " + n },
    kind: kindFor(chatJob),
  });
  await w.post("bots", { type: "save", bots: [teammate(81), teammate(82)] });
  const change = async (value: object) => {
    const { body, status } = await w.post("chats", {
      ...{ projectId: w.project.id, ...value },
    });
    assert.equal(status, 200, JSON.stringify(body));
    await w.observe();
    w.pass(1);
  };
  const link = (n: number, more: object = {}) =>
    change({ type: "link", id: uuid(n), agentId: "talk", ...more });
  await link(70);
  c.spend("talk", 1);
  w.pass(1);
  await link(71, { botId: uuid(81), replaces: uuid(70) });
  c.spend("talk", 2);
  w.pass(1);
  await change({ type: "unlink", id: uuid(71) });
  await link(72, { botId: uuid(82) });
  c.spend("talk", 4);
  w.pass(1);
  await change({ type: "unlink", id: uuid(72) });
  c.spend("talk", 100);
  const [week] = (await c.project()).periods;
  assert.deepEqual([week.chats?.amount, amount(week)], [7, 7]);
  assert.deepEqual(
    week.bots.map((b) => [b.botId, b.cost.amount]),
    [
      [uuid(82), 4],
      [uuid(81), 2],
      [undefined, 1],
    ],
  );
});

test("Requests at the same time read a record once", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  for (let i = 0; i < 50; i++) c.spend(agent, 1);
  const records = w.services.records!;
  const before = records.read;
  let read = 0;
  t.mock.method(records, "read", ((...[file, state, save]) =>
    before(file, state, (messages, next) => {
      read += messages.length;
      save(messages, next);
    })) satisfies typeof records.read);
  const answers = await Promise.all([c.task(), c.project(), c.task()]);
  assert.equal(read, 50);
  assert.deepEqual(
    [answers[0].total.amount, answers[2].total.amount],
    [50, 50],
  );
  assert.equal(amount(answers[1].periods[0]), 50);
});

test("Only the five most expensive tasks are shown, the first one first", async (t) => {
  const { w, c } = await start(t);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const request = await alone(w, { taskId: "example/app#" + n });
    c.spend(w.agent(request.requestId), n);
  }
  const [week] = (await c.project()).periods;
  assert.deepEqual(
    week.tasks.map((task) => task.cost.amount),
    [6, 5, 4, 3, 2],
  );
  assert.equal(amount(week), 21);
});

test("The check of each minute reads the records without a page", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 3);
  await w.observe();
  // It reads in the background, so nothing waits for it.
  const saved = () => {
    const store = openCosts(w.dbPath);
    const { length } = store.messages(agent);
    store.close();
    return length;
  };
  for (let i = 0; i < 200 && !saved(); i++) await wait(10);
  c.f.remove(c.f.claude(agent));
  assert.equal((await c.task()).total.amount, 3);
});

test("Only a task of a linked project has a cost, and an answer has no path", async (t) => {
  const { w, c } = await start(t);
  const agent = w.agent((await alone(w)).requestId);
  c.spend(agent, 1);
  const task = encodeURIComponent(taskId);
  assert.equal((await w.get(`costs/task?project=${w.project.id}`)).status, 400);
  assert.equal(
    (await w.get(`costs/task?project=${uuid(80)}&task=${task}`)).status,
    404,
  );
  assert.equal((await w.get("costs/project?project=" + uuid(80))).status, 404);
  const answers = JSON.stringify([await c.task(), await c.project()]);
  assert.doesNotMatch(answers, /secret|private|\.claude/);
});

test("Each launch has its own cost, with the message that asks for its pull request", async (t) => {
  const { w, c } = await start(t, { openPR: true });
  const request = await w.launch();
  const agent = w.agent(request.requestId);
  c.spend(agent, 1);
  w.write(request);
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  w.pass(1);
  c.spend(agent, 2);
  // The records of this one are not known.
  const other = await alone(w, { bot: undefined });
  await c.project();
  const { status, body } = await w.get("results?project=" + w.project.id);
  assert.equal(status, 200, JSON.stringify(body));
  const { steps } = results.parse(body);
  const costOf = (id: string) => steps.find((s) => s.id === id)!.cost;
  assert.equal(costOf(request.requestId)?.known?.amount, 3);
  assert.deepEqual(costOf(other.requestId), {});
});
