import { NotThere } from "./sources/roles.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { chatPrompt, leadJob, leadPath } from "../shared/chat.ts";
import { endPath } from "../shared/completions.ts";
import { launchBranch } from "../shared/launch.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type RoadmapRequest,
  type ShownRoadmap,
  type ShownStep,
  type Until,
} from "../shared/schema/roadmaps.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { memory } from "./repositories.fixture.ts";
import { onGitHub, uuid, world, type Home } from "./workflows.fixture.ts";

type Pull = {
  number: number;
  branch: string;
  title: string;
  state: "OPEN" | "CLOSED" | "MERGED";
  base: string;
  commit?: string;
};

export const leadBot = uuid(20);

export const task = (n: number) => "example/app#" + n;

// The step that the lead of a project sends for the task with this number.
export const step = (n: number, more: object = {}) => ({
  ...{ key: "step-" + n, taskId: task(n), botId: uuid(1) },
  ...{ reason: "It comes now.", ...more },
});

export const after = (...keys: (string | [string, Until])[]) =>
  keys.map((key) =>
    typeof key === "string"
      ? { step: key, until: "merged" }
      : { step: key[0], until: key[1] },
  );

// A project with a teammate that leads its work, and a GitHub with several pull
// requests. Its workflow is off, unless the test turns it on.
export async function leadWorld(
  t: TestContext,
  settings: Partial<Workflow> = { on: false },
  home: Home = onGitHub,
  tool: OrchestratorId = "paseo",
) {
  const w = await world(t, settings, tool, home);
  const { services, state } = w;
  const tasks = new Map<string, Task>(
    [1, 2, 3, 4].map((n) => [
      home.idOf(n),
      { id: home.idOf(n), title: "Issue " + n, url: "", digest: "first" },
    ]),
  );
  const pulls: Pull[] = [];
  const more = { tasksDown: false };
  const url = ({ number }: Pull) =>
    "https://github.com/example/app/pull/" + number;
  services.readTaskDetail = async (id) => {
    if (more.tasksDown) throw Error("private");
    const found = tasks.get(id);
    if (!found) throw new NotThere("This issue is not on GitHub.");
    return structuredClone(found);
  };
  const { readOutcomes } = services;
  services.readOutcomes = (repository, wanted) =>
    new Map(
      [...readOutcomes(repository, wanted)].map(([item, others]) => {
        const mine = pulls
          .filter((p) => p.branch === item || p.number === item)
          .map((p) => ({
            ...{ number: p.number, url: url(p), title: p.title },
            ...{ state: p.state, isCrossRepository: false },
          }));
        return [item, others.then((list) => [...mine, ...list])];
      }),
    );
  services.readMerge = async (_, number) => {
    if (state.githubDown) throw Error("private");
    const {
      title,
      state: now,
      base,
      commit,
    } = pulls.find((p) => p.number === number)!;
    return { title, state: now, base, commit };
  };
  const bot: Bot = {
    ...{ id: leadBot, sourceId: w.root, name: "Chief of Staff" },
    ...{ picture: "cat", kind: "chief", comments: false },
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
    instructions: "Be brief.",
  };
  const ok = async (path: string, body: unknown) => {
    const answer = await w.post(path, body);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body;
  };
  await ok("bots", { type: "save", bots: [bot] });
  const talk = (more: object = {}, project = w.project) => {
    const request = {
      ...{ type: "start" as const, id: crypto.randomUUID() },
      ...{ projectId: project.id, orchestrator: "paseo" as const },
      ...{ provider: "codex" as const, instructions: "What is next?" },
      bot: { id: bot.id, instructions: bot.instructions },
      ...more,
    };
    return {
      ...request,
      prompt: chatPrompt(project, request, false, leadJob),
    };
  };
  const conversation = talk();
  await ok("chats", conversation);
  const given = state.started.at(-1)!.prompt;
  const key = /Bearer (\S+?)"/.exec(given)![1];
  // It answered, and waits for the next question.
  w.end(w.agent(conversation.id));
  state.started = [];
  await w.observe();

  const ask = async (
    method: "GET" | "POST",
    body?: unknown,
    headers: Record<string, string> = {},
    path = leadPath,
  ) => {
    const response = await fetch(w.page().origin + path, {
      method,
      headers: {
        authorization: "Bearer " + key,
        ...(body !== undefined && { "content-type": "application/json" }),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  // The first kind counts more, because an earlier plan stays until the owner dismisses it.
  const of = async (
    kinds: ShownRoadmap["state"]["kind"][],
  ): Promise<ShownRoadmap | undefined> => {
    const mine = (await w.read()).roadmaps!.filter(
      (r) => r.projectId === w.project.id,
    );
    return kinds
      .map((kind) => mine.find((r) => r.state.kind === kind))
      .find((r) => r);
  };
  const l = {
    ...{ w, bot, talk, conversation, given, key, ask, ok, tasks, pulls, more },
    propose: (steps: unknown[], rest: object = {}) =>
      ask("POST", { steps, ...rest }),
    // What the lead gets back when Ducky refuses.
    async problems(steps: unknown[], rest: object = {}) {
      const { status, body } = await l.propose(steps, rest);
      assert.equal(status, 409, JSON.stringify(body));
      return (body.problems as { step?: string; problem: string }[]).map(
        ({ step, problem }) => (step ? step + ": " : "") + problem,
      );
    },
    proposed: () => of(["proposed", "refused"]),
    approved: () => of(["running", "stopped", "done"]),
    send: (request: RoadmapRequest) => w.post("roadmaps", request),
    // The project gets more than the first six tasks, up to this number.
    addTasks(last: number) {
      for (let n = tasks.size + 1; n <= last; n++)
        tasks.set(task(n), {
          ...{ id: task(n), title: "Issue " + n, url: "", digest: "first" },
        });
      while (w.addTask() !== task(last));
    },
    async approve() {
      const { id, version } = (await l.proposed())!;
      return l.send({ type: "approve", id, version });
    },
    // The lead proposes it and the owner approves it, then Ducky looks.
    async run(steps: unknown[], rest: object = {}) {
      const { status, body } = await l.propose(steps, rest);
      assert.equal(status, 200, JSON.stringify(body));
      const answer = await l.approve();
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      await l.look();
    },
    // Two checks, because a step often starts after the one that saw its reason.
    async look() {
      await w.observe();
      await w.observe();
    },
    // In the plan that runs, or in another one of the project.
    async step(n: number): Promise<ShownStep> {
      const plans = (await w.read()).roadmaps!.filter(
        (r) => !["proposed", "refused"].includes(r.state.kind),
      );
      return [(await l.approved())!, ...plans]
        .flatMap((r) => r.steps)
        .find((s) => s.key === "step-" + n)!;
    },
    // "1 working, 2 waiting"
    async states() {
      const { steps } = (await l.approved())!;
      return steps
        .map((s) => s.key.replace("step-", "") + " " + s.state.kind)
        .join(", ");
    },
    // An agent that the owner started for a task, without a plan.
    async busy(n: number) {
      const launch = w.approved({ taskId: task(n) });
      return w.launch(
        settings.on === false ? { ...launch, workflow: undefined } : launch,
      );
    },
    // The launches of the steps, in their order.
    started: () => state.started.map((s) => s.requestId),
    // The agent of a step ends, with a commit.
    async write(n: number) {
      const { launchId } = await l.step(n);
      memory.commit(join(w.trees, launchId), "Work " + n);
      w.end(w.agent(launchId));
    },
    // The agent of a step says how it ended, and ends.
    async say(n: number, body: object) {
      const { launchId } = await l.step(n);
      const agent = w.agent(launchId);
      const given =
        state.sent.findLast((s) => s.id === agent) ??
        state.started.find((s) => s.requestId === launchId)!;
      const key = /Bearer (\S+?)"/.exec(given.prompt)![1];
      const answer = await ask(
        ...(["POST", body, { authorization: "Bearer " + key }] as const),
        endPath,
      );
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      w.end(agent);
    },
    async openPull(n: number, more: Partial<Pull> = {}) {
      const { launchId } = await l.step(n);
      const pull: Pull = {
        ...{ number: 70 + n, branch: launchBranch(launchId) },
        ...{ title: "Change " + n, state: "OPEN", base: "main", ...more },
      };
      pulls.push(pull);
      return pull;
    },
    merge(pull: Pull) {
      memory.commit(w.github, "merge " + pull.number);
      pull.state = "MERGED";
      pull.commit = memory.id(w.github, "main");
    },
    // A step from its agent to its merge.
    async finish(n: number) {
      await l.write(n);
      l.merge(await l.openPull(n));
      await l.look();
    },
  };
  return l;
}

export type LeadWorld = Awaited<ReturnType<typeof leadWorld>>;

// Another project of the same world, with its own lead and one teammate. `n` makes their
// IDs.
export async function otherLead(l: LeadWorld, n = 40) {
  const { w } = l;
  const project = await w.addProject();
  const { sourceId } = project;
  const lead = { ...l.bot, id: uuid(n), sourceId };
  const botId = uuid(n + 1);
  await l.ok("bots", {
    ...{ type: "save", bots: [lead, { ...w.bots[0], id: botId, sourceId }] },
  });
  const conversation = l.talk(
    { bot: { id: lead.id, instructions: lead.instructions } },
    project,
  );
  await l.ok("chats", conversation);
  const [, key] = /Bearer (\S+?)"/.exec(w.state.started.pop()!.prompt)!;
  w.end(w.agent(conversation.id));
  await w.observe();
  const authorization = "Bearer " + key;
  const mine = async () =>
    (await w.read()).roadmaps!.filter((r) => r.projectId === project.id);
  return {
    project,
    ask: () => l.ask("GET", undefined, { authorization }),
    propose: (steps: object[]) =>
      l.ask(
        "POST",
        { steps: steps.map((s) => ({ ...s, botId })) },
        { authorization },
      ),
    approved: async () =>
      (await mine()).find((r) => r.state.kind !== "proposed"),
    async approve() {
      const { id, version } = (await mine()).find(
        (r) => r.state.kind === "proposed",
      )!;
      return l.send({ type: "approve", id, version });
    },
  };
}
