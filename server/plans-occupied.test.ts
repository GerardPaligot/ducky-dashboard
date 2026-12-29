import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { launchPrompt } from "../shared/launch.ts";
import { publishPrompt } from "../shared/publish.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { memory } from "./repositories.fixture.ts";
import { leadWorld, step, task } from "./roadmaps.fixture.ts";
import {
  byHand,
  review,
  taskId,
  world,
  type World,
} from "./workflows.fixture.ts";

const before = "agent-before";

// A launch without the steps that follow it.
const alone = (w: World, orchestrator = w.tool): ApprovedLaunch => ({
  ...w.approved({ orchestrator }),
  workflow: undefined,
});

const ids = (w: World) => w.state.started.map((s) => s.requestId);

const plansOf = async (w: World) => (await w.read()).plans!.list;

const stateOf = async (w: World, { requestId }: ApprovedLaunch) =>
  (await plansOf(w)).find((p) => p.id === requestId)?.state;

const works = "An agent already works on this task: “Work”.";

async function asks(
  w: World,
  planned: ApprovedLaunch,
  reason = works,
  message?: string,
) {
  assert.deepEqual(
    await stateOf(w, planned),
    { kind: "stopped", asks: true, reason },
    message,
  );
  assert(!ids(w).includes(planned.requestId), message);
}

// A planned agent whose condition is met, while one that the owner started works there.
async function asking(w: World) {
  const planned = await w.plan(before);
  const mine = await w.launch(alone(w));
  w.end(before);
  await w.observe();
  await asks(w, planned);
  return { planned, mine, id: planned.requestId };
}

// Runs once, after the last look at the agents and before the start.
function justBefore(w: World, act: () => Promise<unknown>) {
  const tool = w.services.orchestrators.find((o) => o.id === w.tool)!;
  const { accounts } = tool;
  tool.accounts = async (...args) => {
    tool.accounts = accounts;
    await act();
    return accounts(...args);
  };
}

test("A planned agent asks for each kind of work that is on its task", async (t) => {
  const lost = (w: World) => {
    w.state.answer = async () => {
      w.state.answer = undefined;
      throw Error("private");
    };
  };
  const cases: Record<
    string,
    [prepare: (w: World) => Promise<unknown>, reason: string]
  > = {
    working: [(w) => w.launch(alone(w)), works],
    "waiting for an answer": [
      async (w) => {
        const { requestId } = await w.launch(alone(w));
        w.set(w.agent(requestId), { status: "waiting" });
      },
      works,
    ],
    "not confirmed, however old": [
      async (w) => {
        lost(w);
        await w.launch(alone(w));
        w.pass(60);
      },
      "Ducky does not know if Bot 1 started on this task. Check Paseo.",
    ],
    "just launched, and not listed": [
      async (w) => {
        await w.launch(alone(w));
        w.state.agents.pop();
      },
      "Bot 1 was just started on this task.",
    ],
    "a message that the agent did not read yet": [
      async (w) => {
        const { requestId } = await w.launch(alone(w));
        const existingAgentId = w.agent(requestId);
        w.end(existingAgentId);
        w.pass(10);
        lost(w);
        await w.launch({
          ...w.approved({ existingAgentId, account: undefined }),
          workflow: undefined,
        });
      },
      "Bot 1 just got a message about this task.",
    ],
    "a workflow that goes on": [
      async (w) => {
        const { requestId } = await w.launch();
        w.end(w.agent(requestId));
        w.pass(10);
      },
      "The workflow of Bot 1 is not finished on this task.",
    ],
    "a workflow that stopped": [
      async (w) => {
        const { requestId } = await w.launch();
        w.end(w.agent(requestId), { status: "failed" });
        w.pass(10);
        await w.observe();
        assert.equal(await w.at(), "stopped code");
      },
      "The workflow of Bot 1 stopped on this task, and you can still resume it.",
    ],
    "an agent of a tool, on a pull request of the task": [
      async (w) => {
        const path = join(w.trees, "own");
        memory.addWorktree(w.root, path, {
          create: "own",
          from: "origin/main",
        });
        const { root, state } = w;
        state.workspaces.push({ path, root, name: "Own", handle: path });
        state.agents.push({
          ...{ id: "own", tool: "orca", provider: "claude", title: "Mine" },
          ...{ parsableTitle: "", status: "running", reusable: false },
          ...{ updatedAt: new Date().toISOString(), cwd: path, path },
        });
        state.listed = true;
        state.pull = {
          ...{ number: 9, title: "Change", branch: "own", taskIds: [taskId] },
          url: "https://github.com/example/app/pull/9",
          ...{ isCrossRepository: false, review: "unknown" },
        };
      },
      "An agent already works on this task: “Mine”.",
    ],
  };
  for (const [name, [prepare, reason]] of Object.entries(cases))
    await t.test(name, async (t) => {
      const w = await world(t);
      const planned = await w.plan(before);
      await prepare(w);
      w.end(before);
      await w.observe();
      await asks(w, planned, reason);
      const { activity } = await w.read();
      assert(activity!.some((a) => a.kind === "plan-attention"));
    });
});

test("What ended on the task does not hold back a planned agent", async (t) => {
  const w = await world(t);
  const planned = await w.plan(before);
  const mine = await w.launch(alone(w));
  w.end(w.agent(mine.requestId));
  w.end(before);
  await w.observe();
  assert.deepEqual(ids(w), [mine.requestId, planned.requestId]);
});

test("A click between the condition and the start is seen", async (t) => {
  const w = await world(t);
  const planned = await w.plan(before);
  const mine = alone(w);
  w.end(before);
  justBefore(w, () => w.launch(mine));
  await w.observe();
  assert.deepEqual(ids(w), [mine.requestId]);
  await asks(w, planned, "Bot 1 was just started on this task.");
});

test("A click while Orca makes the planned agent wait for its turn is seen", async (t) => {
  const w = await world(t, {}, "orca");
  const planned = await w.plan(before);
  const mine = alone(w);
  w.end(before);
  w.state.queue = async () => {
    w.state.queue = undefined;
    await w.launch(mine);
  };
  await w.observe();
  assert.deepEqual(ids(w), [mine.requestId]);
  await asks(w, planned, "Bot 1 was just started on this task.");
});

for (const tool of ["paseo", "orca"] as const)
  test(`Two planned agents that are ready for one task never both start in ${tool}`, async (t) => {
    const w = await world(t, {}, tool);
    // Orca asks a second time, when its turn comes. The start must not count itself then.
    const both = [await w.plan(before, w.approved()), await w.plan(before)];
    w.end(before);
    await w.observe();
    await w.observe();
    assert.equal(ids(w).length, 1);
    const other = both.find((p) => !ids(w).includes(p.requestId))!;
    const state = await stateOf(w, other);
    assert(state?.kind === "stopped" && state.asks);
    assert.match(state.reason, /Bot 1 was just started|already works/);
  });

test("Start it anyway starts one agent, also after two clicks", async (t) => {
  const w = await world(t);
  const { planned, mine, id } = await asking(w);
  const answers = await Promise.all(
    [1, 2].map(() => w.post("plans", { type: "start", id })),
  );
  assert.deepEqual(answers.map((a) => a.status).sort(), [200, 404]);
  assert.deepEqual(ids(w), [mine.requestId, planned.requestId]);
  assert.deepEqual(await plansOf(w), []);
});

test("Wait until it is finished starts the agent later without a question", async (t) => {
  const w = await world(t);
  const { planned, mine, id } = await asking(w);
  const answers = await Promise.all(
    [1, 2].map(() => w.post("plans", { type: "wait", id })),
  );
  assert.deepEqual(
    answers.map((a) => a.status),
    [200, 200],
  );
  const waiting = { kind: "waiting", note: works };
  assert.deepEqual(await stateOf(w, planned), waiting);
  await w.restart();
  await w.observe();
  assert.deepEqual(await stateOf(w, planned), waiting);
  assert.deepEqual(ids(w), [mine.requestId]);
  // The owner can clean up the agent that it waited for first.
  w.state.agents = w.state.agents.filter((a) => a.id !== before);
  w.end(w.agent(mine.requestId));
  await w.observe();
  assert.deepEqual(ids(w), [mine.requestId, planned.requestId]);
  assert.deepEqual(await plansOf(w), []);
});

test("Cancel the plan starts nothing", async (t) => {
  const w = await world(t);
  const { mine, id } = await asking(w);
  const cancel = () => w.post("plans", { type: "cancel", id });
  assert.equal((await cancel()).status, 200);
  assert.equal((await cancel()).status, 200);
  w.end(w.agent(mine.requestId));
  await w.observe();
  assert.deepEqual(ids(w), [mine.requestId]);
  assert.deepEqual(await plansOf(w), []);
  assert.equal((await w.post("plans", { type: "wait", id })).status, 404);
});

test("Only a plan that asks can be told to wait", async (t) => {
  const w = await world(t);
  const { requestId: id } = await w.plan(before);
  const wait = () => w.post("plans", { type: "wait", id });
  assert.equal((await wait()).status, 409);
  w.end(before, { status: "failed" });
  await w.observe();
  const [{ state }] = await plansOf(w);
  assert.equal(state.kind, "stopped");
  assert.equal((await wait()).status, 409);
  assert.deepEqual((await plansOf(w))[0].state, state);
});

test("The question outlives a restart, and nothing starts before the choice", async (t) => {
  const w = await world(t);
  const { planned, mine, id } = await asking(w);
  await w.restart();
  w.end(w.agent(mine.requestId));
  w.pass(10);
  await w.observe();
  await asks(w, planned);
  assert.equal((await w.post("plans", { type: "wait", id })).status, 200);
  await w.observe();
  assert.deepEqual(ids(w), [mine.requestId, planned.requestId]);
});

test("A tool that does not answer keeps the plan waiting, also one that it does not use", async (t) => {
  const cases: [OrchestratorId, string][] = [
    ["paseo", "Paseo"],
    ["orca", "Orca"],
  ];
  for (const [silent, name] of cases)
    await t.test(silent, async (t) => {
      const w = await world(t);
      const planned = await w.plan(before);
      const mine = await w.launch(alone(w, "orca"));
      w.pass(10);
      w.end(before);
      w.state.down = [silent];
      await w.observe();
      const unread = { kind: "waiting", note: `Ducky cannot check ${name}.` };
      assert.deepEqual(await stateOf(w, planned), unread);
      w.state.down = [];
      // It answers, but without the project.
      if (silent === "orca") {
        w.state.hiding = [silent];
        await w.observe();
        assert.deepEqual(await stateOf(w, planned), unread);
        w.state.hiding = [];
      }
      await w.observe();
      await asks(w, planned);
      assert.deepEqual(ids(w), [mine.requestId]);
    });
});

// Its reviewer is linked to the task only by the pull request.
async function reviewed(w: World) {
  const planned = await w.plan(before, {
    ...alone(w),
    includeRelated: false,
  });
  const author = await w.launch(w.approved({}, []));
  w.write(author);
  w.openPull(author, { taskIds: [taskId] });
  w.state.listed = true;
  await w.observe();
  await byHand(w, "reviewer");
  const reviewer = w.state.agents.at(-1)!;
  w.pass(10);
  return { planned, reviewer };
}

type Sources = Awaited<ReturnType<World["services"]["readProjectSources"]>>;

function answering(w: World, change: (data: Sources) => Partial<Sources>) {
  const { readProjectSources } = w.services;
  w.services.readProjectSources = async (...args) => {
    const data = await readProjectSources(...args);
    return { ...data, ...change(data) };
  };
  return () => (w.services.readProjectSources = readProjectSources);
}

test("A list that is not read keeps the plan waiting", async (t) => {
  const slow = "GitHub is slow.";
  const cases: [string, string, () => Partial<Sources>][] = [
    [
      "pull requests",
      "Ducky cannot check GitHub.",
      () => ({ prs: [], errors: { github: slow } }),
    ],
    ["tasks", slow, () => ({ tasks: [], errors: { githubTasks: slow } })],
  ];
  for (const [name, note, change] of cases)
    await t.test(name, async (t) => {
      const w = await world(t);
      const { planned } = await reviewed(w);
      const started = ids(w);
      const answers = answering(w, change);
      w.end(before);
      await w.observe();
      assert.deepEqual(await stateOf(w, planned), { kind: "waiting", note });
      assert.deepEqual(ids(w), started);
      answers();
      await w.observe();
      const { state } = (await plansOf(w)).find(
        (p) => p.id === planned.requestId,
      )!;
      assert(state.kind === "stopped" && state.asks, state.kind);
      assert.deepEqual(ids(w), started);
    });
});

test("A list that is too long to be complete does not hold back the plan", async (t) => {
  const w = await world(t);
  const { planned, reviewer } = await reviewed(w);
  const asked: string[][] = [];
  const { readProjectSources } = w.services;
  w.services.readProjectSources = async (...args) => {
    asked.push(args[2] ?? []);
    const data = await readProjectSources(...args);
    return { ...data, errors: { githubTasks: "Only a part is shown." } };
  };
  w.end(reviewer.id);
  w.end(before);
  await w.observe();
  assert.equal(ids(w).at(-1), planned.requestId);
  assert(asked.some((list) => list.includes(taskId)));
});

test("A plan that waits for an agent of its task starts without a question after it", async (t) => {
  await t.test("the author, whose workflow goes on", async (t) => {
    const w = await world(t);
    const author = await w.launch();
    const planned = await w.plan(w.agent(author.requestId));
    w.write(author);
    w.openPull(author);
    await w.observe();
    assert(ids(w).includes(planned.requestId));
  });
  await t.test("a reviewer, while another one works", async (t) => {
    const w = await world(t);
    await w.hire(2);
    await w.reviewing({ taskIds: [taskId] });
    const [author, first, second] = ids(w);
    const planned = await w.plan(w.agent(first));
    w.end(w.agent(first));
    await w.observe();
    assert.deepEqual(ids(w), [author, first, second, planned.requestId]);
  });
});

// A review of the pull request, without a bot.
function reviewOf(w: World): ApprovedLaunch {
  const { bot, prompt: _, workflow: __, ...rest } = w.approved();
  const pull = w.state.pull!;
  const request = {
    ...{ ...rest, taskId: undefined, profile: "reviewer" as const },
    ...{ prNumber: pull.number, revision: pull.headRefOid },
  };
  const prompt = launchPrompt(request, {
    ...{ agents: [], issues: [], errors: {}, tasks: [], prs: [pull] },
    projects: [w.project],
  });
  return { ...request, prompt };
}

test("A planned review asks for an author that works, not for one that finished", async (t) => {
  const review = async (w: World) => {
    const author = await w.launch(w.approved({}, []));
    w.write(author);
    w.openPull(author, { taskIds: [taskId] });
    w.state.listed = true;
    await w.observe();
    return { author, planned: await w.plan(before, reviewOf(w)) };
  };
  await t.test("finished", async (t) => {
    const w = await world(t);
    const { author, planned } = await review(w);
    w.end(before);
    await w.observe();
    assert.deepEqual(ids(w), [author.requestId, planned.requestId]);
  });
  await t.test("working", async (t) => {
    const w = await world(t);
    const { author, planned } = await review(w);
    w.set(w.agent(author.requestId), { status: "running" });
    w.end(before);
    await w.observe();
    await asks(w, planned);
  });
  await t.test("another review that just started", async (t) => {
    const w = await world(t);
    const { planned } = await review(w);
    w.end(before);
    justBefore(w, () => byHand(w, "reviewer"));
    await w.observe();
    await asks(w, planned, "An agent was just started on this task.");
  });
});

test("“Open PR” between the last look and the start is seen", async (t) => {
  const w = await world(t);
  const planned = await w.plan(before);
  const mine = await w.launch(alone(w));
  w.write(mine);
  w.pass(10);
  const agent = (await w.read()).agents.find(
    (a) => a.id === w.agent(mine.requestId),
  )!;
  w.end(before);
  justBefore(w, async () => {
    const { status, body } = await w.post("publish", {
      ...{ requestId: crypto.randomUUID(), agentId: agent.id, draft: false },
      ...{ updatedAt: agent.updatedAt },
      prompt: publishPrompt(agent.unsent!, false),
    });
    assert.equal(status, 200, JSON.stringify(body));
  });
  await w.observe();
  await asks(w, planned, "Bot 1 just got a message about this task.");
});

// What a check of the plans asks GitHub and Git, in its order.
function reads(w: World) {
  const asked: string[] = [];
  const { forgetTasks, readProjectSources } = w.services;
  w.services.forgetTasks = (...args) => {
    asked.push("forget");
    forgetTasks(...args);
  };
  w.services.readProjectSources = (...args) => {
    asked.push("read");
    return readProjectSources(...args);
  };
  return asked;
}

test("Ducky looks for others only when a planned agent has a place, and with the new task list", async (t) => {
  const w = await world(t);
  const planned = await w.plan(before);
  assert.equal(
    (await w.post("plans", { type: "pause", paused: true })).status,
    200,
  );
  w.end(before);
  const asked = reads(w);
  await w.observe();
  const state = await stateOf(w, planned);
  assert(state?.kind === "waiting" && state.queue?.by === "switch");
  assert.deepEqual(asked, []);
  await w.post("plans", { type: "pause", paused: false });
  await w.observe();
  assert.deepEqual(ids(w), [planned.requestId]);
  assert.equal(asked[0], "forget");
});

test("A tool that does not list the project any more holds back a plan for some minutes only", async (t) => {
  const w = await world(t);
  const planned = await w.plan(before);
  const mine = await w.launch(alone(w, "orca"));
  w.end(w.agent(mine.requestId));
  w.pass(10);
  w.end(before);
  w.state.hiding = ["orca"];
  await w.observe();
  assert.deepEqual(await stateOf(w, planned), {
    ...{ kind: "waiting", note: "Ducky cannot check Orca." },
  });
  w.pass(6);
  await w.observe();
  assert.deepEqual(ids(w), [mine.requestId, planned.requestId]);
});

test("After “Wait until it is finished”, only the task counts, not the first agent", async (t) => {
  await t.test("it failed with other work", async (t) => {
    const w = await world(t);
    const { planned, mine, id } = await asking(w);
    await w.post("plans", { type: "wait", id });
    w.end(before, { status: "failed" });
    await w.observe();
    assert.deepEqual(await stateOf(w, planned), {
      ...{ kind: "waiting", note: works },
    });
    w.end(w.agent(mine.requestId));
    await w.observe();
    assert.deepEqual(ids(w), [mine.requestId, planned.requestId]);
  });
  await t.test("it works on the task again", async (t) => {
    const w = await world(t);
    // Its workflow goes on, which the plan did not wait for.
    const first = await w.launch();
    const agent = w.agent(first.requestId);
    const planned = await w.plan(agent);
    const mine = await w.launch(alone(w));
    w.write(first);
    w.openPull(first);
    await w.observe();
    await asks(w, planned);
    await w.post("plans", { type: "wait", id: planned.requestId });
    w.set(agent, { status: "running" });
    w.end(w.agent(mine.requestId));
    await w.observe();
    assert.deepEqual(await stateOf(w, planned), {
      ...{ kind: "waiting", note: works },
    });
    w.end(agent);
    w.end(review(first));
    await w.observe();
    assert(ids(w).includes(planned.requestId));
  });
});

// A workflow that stopped with an open pull request, and can still go on.
async function halted(w: World) {
  await w.hire(1);
  const author = await w.reviewing({ taskIds: [taskId] });
  w.state.listed = true;
  w.end(w.agent(ids(w).at(-1)!), { status: "failed" });
  w.pass(10);
  await w.observe();
  assert.equal((await w.run(author.requestId)).state.kind, "stopped");
  return ids(w);
}

test("The workflow of a pull request does not hold back a plan that is about it", async (t) => {
  await t.test("a review of it", async (t) => {
    const w = await world(t);
    const started = await halted(w);
    const planned = await w.plan(before, reviewOf(w));
    w.end(before);
    await w.observe();
    assert.deepEqual(ids(w), [...started, planned.requestId]);
  });
  await t.test("an agent that waits for its merge", async (t) => {
    const w = await world(t);
    const started = await halted(w);
    const { number } = w.state.pull!;
    const request = alone(w);
    const condition = { type: "pr", number };
    const { status, body } = await w.post("plans", {
      ...{ type: "create", request, condition },
    });
    assert.equal(status, 200, JSON.stringify(body));
    memory.commit(w.github, "merge");
    w.services.readMerge = async () => ({
      ...{ title: "Change", state: "MERGED", base: "main" },
      commit: memory.id(w.github, "main"),
    });
    await w.observe();
    assert.deepEqual(ids(w), [...started, request.requestId]);
  });
});

test("A step of a Chief of Staff stops for an agent that started in the same minute", async (t) => {
  const l = await leadWorld(t);
  const mine = l.w.approved({ taskId: task(1) });
  await l.propose([step(1)]);
  await l.approve();
  justBefore(l.w, () => l.w.launch({ ...mine, workflow: undefined }));
  await l.w.observe();
  assert.deepEqual(l.started(), [mine.requestId]);
  assert.deepEqual((await l.step(1)).state, {
    ...{ kind: "stopped", reason: "Bot 1 was just started on this task." },
  });
});

test("An old start that nobody confirmed does not stop a step", async (t) => {
  const l = await leadWorld(t);
  const { state } = l.w;
  state.answer = () => Promise.reject(Error("private"));
  await l.busy(1);
  state.answer = undefined;
  l.w.pass(10);
  await l.run([step(1)]);
  assert.equal((await l.step(1)).state.kind, "working");
});

test("The owner sees before the approval that an agent works on a pull request of the task", async (t) => {
  const l = await leadWorld(t);
  const { w } = l;
  const { requestId } = await l.busy(3);
  w.write(w.approved({ requestId }));
  w.openPull(w.approved({ requestId }), { taskIds: [task(1)] });
  w.state.listed = true;
  w.pass(10);
  assert.equal((await l.propose([step(1)])).status, 200);
  await byHand(w, "reviewer");
  const answer = await l.approve();
  assert.equal(answer.status, 409, JSON.stringify(answer.body));
  assert.deepEqual(await l.problems([step(1)]), ["step-1: " + works]);
});

test("A limit of GitHub makes a planned agent wait and say so, then it starts", async (t) => {
  const w = await world(t);
  const planned = await w.plan(before);
  const answers = answering(w, () => ({
    ...{ prs: [], errors: { github: "The limit of GitHub is reached." } },
  }));
  const back = w.limited(40);
  w.end(before);
  await w.observe();
  const state = await stateOf(w, planned);
  assert(state?.kind === "waiting", state?.kind);
  assert.match(state.note!, /^Ducky waits for GitHub, .* It goes on by itself/);
  back();
  answers();
  await w.observe();
  assert.deepEqual(ids(w), [planned.requestId]);
});
