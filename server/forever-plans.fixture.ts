// A small world for the tests that follow the stories of a plan. What its steps wait for, how
// each one goes on and what the owner does are the real functions. What a workflow or a design
// can become is a short list here, because they have worlds of their own.
import { hasStarted, isOver, needsOwner } from "../shared/roadmaps.ts";
import { covers } from "../shared/covers.ts";
import {
  type Roadmap,
  type Step,
  type StepState,
  type Until,
} from "../shared/schema/roadmaps.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type Completion } from "../shared/schema/completions.ts";
import { type Run, type RunState } from "../shared/schema/workflows.ts";
import * as base from "./forever.fixture.ts";
import * as team from "./forever-team.fixture.ts";
import { type Directory } from "./orchestrators/index.ts";
import { heldOf, queue, ranked, withHold } from "./plans-hold.ts";
import { createStepCheck, wait, type Verdict } from "./plans-steps.ts";
import { heldUntil } from "./slots.ts";
import { createAnswers } from "./roadmaps-answers.ts";
import { createFollowing } from "./roadmaps-follow.ts";
import { createPreparing } from "./roadmaps-prepare.ts";
import { digest } from "./roadmaps-shape.ts";
import { type Services } from "./services.ts";
import { createStarts } from "./starts.ts";
import { type Stores } from "./storage/index.ts";
import { type Turn } from "./workflows-types.ts";

// `alone` has no workflow, `flow` has one, `here` has one whose work stays on this Mac, and
// `design` begins with a design.
type Use = "alone" | "flow" | "here" | "design";

export type PlanKind = {
  name: string;
  steps: { use: Use; after?: [number, Until][] }[];
  // An agent without a workflow tells Ducky how it ends.
  told?: true;
  // They run on another computer.
  elsewhere?: true;
};

export type Pull = { number: number; state: "OPEN" | "CLOSED" | "MERGED" };

// What the engine of the workflows, of the designs or of the results says about a step.
type Life = {
  pull?: Pull;
  run?: "code" | "review" | "you" | "stopped" | "ready" | "asks" | "over";
  // Its workflow has a commit, which a later step can start from.
  commit?: true;
  design?: "working" | "lead" | "you" | "stopped";
  // Its builder said that the design cannot work.
  back?: "working" | "you";
  end?: "open" | "finished" | "asks";
  // When it last said something.
  saidAt?: string;
};

export type PlanWorld = Pick<
  base.World,
  "now" | "ids" | "broken" | "outage" | "agents" | "launches"
> & {
  kind: PlanKind;
  roadmaps: Roadmap[];
  // By the launch of the step.
  lives: Record<string, Life>;
  // Since when the project is not there.
  gone?: number;
};

export const now = () => base.now() as unknown as PlanWorld;
export const load = (world: PlanWorld) =>
  base.load(world as unknown as base.World);
export const set = (more: Partial<PlanWorld>) => load({ ...now(), ...more });
const { at, strict } = base;
const { uuid } = team;

const planId = uuid(400);
const url = (number: number) => "https://github.com/example/app/pull/" + number;

export const planOf = (world = now()) =>
  world.roadmaps.find((r) => r.state.kind !== "proposed")!;
export const lifeOf = (id: string, world = now()): Life =>
  world.lives[id] ?? {};
export const setLife = (id: string, more: Partial<Life>) =>
  set({
    lives: {
      ...now().lives,
      [id]: { ...lifeOf(id), ...more, ...("end" in more && { saidAt: at() }) },
    },
  });
export const agentOf = (id: string, world = now()) =>
  world.agents.find((a) => a.id === "agent-" + id);

export const kindOf = ({ launch }: Step) => launch.instructions as Use;

const runStateOf = ({ pull, run }: Life): RunState => {
  switch (run) {
    case "stopped":
      return {
        ...{ kind: "stopped", step: pull ? "review" : "code", at: at() },
        reason: "Its workflow stopped.",
      };
    case "ready":
    case "asks":
    case "over":
      return { kind: "ready", at: at() };
    case "you":
      return {
        ...{ kind: "waiting", step: pull ? "review" : "code", you: true },
        note: "Which one?",
      };
    default:
      return { kind: "waiting", step: run === "code" ? "code" : "review" };
  }
};

const runOf = (id: string): Run | undefined => {
  const life = lifeOf(id);
  const { commit, pull, run } = life;
  if (!run) return;
  const step = planOf().steps.find((s) => s.launch.requestId === id);
  const asks = {
    ...{ requestId: uuid(1), head: "a", base: "b", at: at(), events: [] },
    answer: { kind: "ask", at: at(), reason: "Because.", question: "Which?" },
  };
  return {
    ...{ id, projectId: team.projectId, title: "A task", createdAt: at() },
    ...{
      state: runStateOf(life),
      done: commit || run === "over" ? ["code"] : [],
    },
    pull: pull && { number: pull.number, url: url(pull.number) },
    dismissed: run === "over" || undefined,
    checks: run === "asks" ? [asks] : undefined,
    next: step && kindOf(step) === "here" ? { local: { stays: true } } : {},
    local: commit && {
      ...{ commit: "c", base: "main", start: "s" },
      done: run === "over" && !pull ? { at: at(), by: "you" } : undefined,
    },
  } as unknown as Run;
};

const completionOf = (id: string): Completion | undefined => {
  const { end, saidAt = at() } = lifeOf(id);
  if (!end) return;
  const time = { at: saidAt };
  const found = { kind: "finished", ...time, result: "Nothing." } as const;
  return {
    ...{ id, projectId: team.projectId, taskId: "example/app#1" },
    ...{ title: "A task", createdAt: at() },
    events:
      end === "asks"
        ? [
            {
              ...{ kind: "question", ...time, because: "scope" },
              ...{ question: "Which one?", recommend: "This one." },
            },
          ]
        : end === "open"
          ? [found]
          : [found, { kind: "completed", ...time, by: "you" }],
  };
};

export const save = (value: Roadmap) =>
  set({ roadmaps: now().roadmaps.map((r) => (r.id === value.id ? value : r)) });

// As `openRoadmaps` keeps them, without a file.
const roadmaps = strict<Stores["roadmaps"]>("roadmaps", {
  list: () => now().roadmaps,
  get: (id: string) => now().roadmaps.find((r) => r.id === id),
  of: () => ({
    approved: now().roadmaps.find((r) => r.state.kind !== "proposed"),
    proposed: now().roadmaps.find((r) => r.state.kind === "proposed"),
  }),
  save,
  approve: (value: Roadmap) => set({ roadmaps: [value] }),
  changeStep(id: string, launchId: string, change: Partial<Step>) {
    const known = now().roadmaps.find((r) => r.id === id);
    const step = known?.steps.find((s) => s.launch.requestId === launchId);
    if (!known || !step) return;
    const next = { ...step, ...change };
    const moved = isOver(next.state) && !isOver(step.state);
    save({
      ...known,
      steps: known.steps.map((s) => (s === step ? next : s)),
      movedAt: moved ? at() : known.movedAt,
    });
  },
});

const stores = strict<Stores>("stores", {
  projects: strict("projects", {
    ...(({ list, all, enabled, assignment, assignments, messagesTo }) => ({
      ...{ list, all, enabled, assignment, assignments, messagesTo },
    }))(base.stores.projects),
    checkoutsOf: base.stores.projects.checkoutsOf,
    problemSince: () => now().gone,
  }),
  bots: base.stores.bots,
  roadmaps,
  ownBots: strict("ownBots", {
    starts: { open: () => [], get: () => undefined },
    questions: { open: () => [], get: () => undefined },
  }),
  splits: strict("splits", { list: () => [], get: () => undefined }),
  plans: strict("plans", { list: () => [], get: () => undefined }),
  workflows: strict("workflows", { run: runOf, moveEarly: () => {} }),
  completions: strict("completions", {
    get: completionOf,
    wasAsked: () => !!now().kind.told,
  }),
  designs: strict("designs", {
    ofWork: (id: string) =>
      lifeOf(id).design && {
        ...{ id, taskId: "example/app#1", projectId: team.projectId },
        build: { requestId: id },
        end:
          lifeOf(id).design === "stopped"
            ? { kind: "stopped", at: at() }
            : undefined,
      },
    moveEarly: () => {},
  }),
});

const readOutcomes = (_: string, items: (string | number)[]) =>
  new Map(
    items.map((item) => [
      item,
      (async () => {
        const { lives, outage } = now();
        if (outage === "code") throw Error("private");
        return Object.entries(lives).flatMap(([id, { pull }]) =>
          pull && [pull.number, "ducky/" + id].includes(item)
            ? [{ ...pull, url: url(pull.number), isCrossRepository: false }]
            : [],
        );
      })(),
    ]),
  );

const services = strict<Services>("services", {
  computers: base.services.computers,
  unclear: undefined,
  limits: { held: () => undefined },
  readOutcomes,
});

const catalog = () => {
  const known = base.catalog();
  return now().gone ? { ...known, workspaces: new Map(), sources: [] } : known;
};
const directory: Directory = async () => catalog();

const turnOf = async ({ requestId }: { requestId: string }): Promise<Turn> => {
  const agent = agentOf(requestId);
  if (now().outage === "tool")
    return {
      ...{ kind: "working", unread: true },
      note: "Ducky cannot check Paseo.",
    };
  if (base.other.isAway())
    return { ...{ kind: "working", unread: true }, away: team.computer };
  if (!agent) return { kind: "none" };
  const { completed, status, updatedAt } = agent;
  if (status === "running") return { kind: "working" };
  if (status === "waiting")
    return { kind: "working", note: "The agent waits for a permission." };
  if (status === "failed")
    return { kind: "lost", reason: "The agent failed.", failed: true };
  const rested = now().now - Date.parse(updatedAt) > 2 * team.minute;
  return completed
    ? { kind: "done", rested }
    : { kind: "unsure", rested, note: "Nobody can tell how it ended." };
};

const viewDesign = async (id: string) => {
  // As for a project whose tool does not answer.
  if (now().outage === "tool" || base.other.isAway()) throw Error("private");
  const { design } = lifeOf(id);
  return {
    ...{ decides: design === "lead" ? "lead" : "you", opinions: [], waits: [] },
    state: { kind: design === "working" ? "working" : "review" },
    note: undefined,
  };
};

const holds = async (id: string) => {
  const { back } = lifeOf(id);
  return (
    back &&
    (back === "you"
      ? { you: "The design changed." }
      : { note: "The design changes first." })
  );
};

export function createEngine() {
  const start = async () => {
    throw Error("The world prepares nothing.");
  };
  const preparing = {
    ...createPreparing(services, stores, async () => ({}) as never, start),
    renew: async (value: Roadmap) => value,
    isDue: () => false,
  };
  const following = createFollowing(
    ...([services, stores] as const),
    { returns: { holds }, turnOf, viewDesign } as unknown as Parameters<
      typeof createFollowing
    >[2],
    preparing,
  );
  return {
    ...{ following, preparing },
    answers: createAnswers(stores, directory, start, preparing, following),
  };
}

const starts = createStarts(stores);

export const hire = (requestId: string) => {
  const { agents, broken, launches } = now();
  if (launches.some((l) => l.requestId === requestId))
    set({ broken: [...broken, "The same request started twice."] });
  set({
    launches: [
      ...launches,
      {
        ...{ requestId, projectId: team.projectId, taskId: "example/app#1" },
        ...{ profile: "auto", orchestrator: "paseo", provider: "codex" },
        computer: base.other.elsewhere(),
        ...{
          status: "started",
          createdAt: at(),
          agentId: "agent-" + requestId,
        },
      },
    ],
    agents: [
      ...agents,
      {
        ...{ id: "agent-" + requestId, launchId: requestId, job: requestId },
        ...{ status: "running", updatedAt: at(), completed: false, said: "" },
      },
    ],
  });
};

// Stands for the planner, which starts a step once its condition is met.
async function startSteps() {
  const { gone, outage } = now();
  const project = base.stores.projects.list()[0];
  const checkBefore = createStepCheck(stores, async () => ({
    verdict:
      now().outage === "code"
        ? wait("Ducky cannot check GitHub.")
        : { kind: "ready", commits: [] },
  }));
  for (const start of starts.list()) {
    const { condition, id, idleSince } = start;
    const step = planOf().steps.find((s) => s.launch.requestId === id)!;
    if (step.state.kind !== "waiting" || outage === "switch") continue;
    const setState = (next: Verdict) => {
      if (next.kind === "ready") return;
      const kept = withHold(start, ranked(start, next));
      if (digest(kept) !== digest(step.state)) starts.setState(id, kept);
    };
    if (base.other.isAway()) {
      setState(queue(start, { note: "It waits.", computer: team.computer }));
      continue;
    }
    if (outage === "plugin" && condition.type === "steps") {
      const { orchestrator, provider } = step.launch;
      const plugin = {
        ...{ name: "workbench", skill: "build", why: "missing" as const },
      };
      const tool = { orchestrator, provider, plugin };
      setState(queue(start, { note: "The plugin is missing.", tool }));
      continue;
    }
    const since = Math.max(
      Date.parse(idleSince!),
      heldUntil(heldOf(start), now().now),
    );
    if (now().now - since > 14 * 24 * 60 * team.minute) {
      starts.setState(id, { kind: "stopped", reason: "14 days have passed." });
      continue;
    }
    if (gone || outage || condition.type !== "steps") continue;
    const verdict = await checkBefore(
      condition,
      { ...project, root: project.sourceId, workspace: project.workspaceId },
      catalog(),
    );
    if (verdict.kind !== "ready") {
      setState(verdict);
      continue;
    }
    if (step.launch.designer) {
      // Its Architect starts first.
      if (!lifeOf(id).design) setLife(id, { design: "working" });
      hire(step.launch.designer.requestId);
    } else {
      hire(id);
      if (kindOf(step) !== "alone") setLife(id, { run: "code" });
    }
    starts.started(id);
  }
}

export async function check({ following } = createEngine()) {
  await base.linkedAgents();
  await following.advance(planOf().id, catalog());
  await startSteps();
}

const launchOf = (use: Use, n: number): ApprovedLaunch =>
  ({
    ...{ requestId: uuid(500 + n), orchestrator: "paseo" },
    ...{
      projectId: team.projectId,
      taskId: "example/app#" + n,
      profile: "auto",
    },
    // The kind of step, which nobody reads here.
    ...{ provider: "codex", account: "codex", instructions: use },
    ...{ prompt: "Do it.", bot: { id: uuid(1), instructions: "Be brief." } },
    computer: base.other.elsewhere(),
    ...(use === "design" && {
      designer: {
        ...{ requestId: uuid(600 + n), orchestrator: "paseo" },
        ...{ profile: "architect", provider: "codex", account: "codex" },
        ...{ instructions: "", prompt: "Design it." },
        bot: { id: uuid(2), instructions: "Be brief." },
      },
    }),
  }) as unknown as ApprovedLaunch;

export function begin(kind: PlanKind) {
  const start = Date.parse("2026-01-01T00:00:00.000Z");
  load({
    ...{ kind, now: start, ids: 0, broken: [], agents: [], launches: [] },
    ...{ lives: {}, roadmaps: [] },
  });
  const steps = kind.steps.map(({ after = [], use }, i): Step => ({
    ...{ key: "step-" + (i + 1), taskId: "example/app#" + (i + 1) },
    ...{ botId: uuid(1), direction: "", reason: "It comes now." },
    after: after.map(([n, until]) => ({ step: "step-" + n, until })),
    ...{ title: "Step " + (i + 1), url: "", changes: [], since: at() },
    ...{ state: { kind: "waiting" }, launch: launchOf(use, i + 1) },
  }));
  set({
    roadmaps: [
      {
        ...{ id: planId, projectId: team.projectId, createdAt: at() },
        ...{ version: "1", state: { kind: "running", at: at() }, steps },
      },
    ],
  });
}

export function keyOf(world = now()) {
  const plan = planOf(world);
  if (plan.state.kind !== "running") return JSON.stringify(plan.state.kind);
  const number = new Map<number, number>();
  return JSON.stringify({
    gone: !!world.gone,
    steps: plan.steps.map((step) => {
      const { after, again, finished, key, launch, pull, state } = step;
      const unseen = !!step.unseenSince;
      const id = launch.requestId;
      const life = lifeOf(id, world);
      const agent = agentOf(id, world);
      if (life.pull && !number.has(life.pull.number))
        number.set(life.pull.number, number.size);
      if (isOver(state))
        return [key, state.kind, !!pull, finished, !!life.commit, life.run];
      return {
        ...{ key, after, again, finished, state: state.kind },
        ...{ told: "told" in state && state.told, unseen },
        pull: pull && number.get(pull.number),
        life: { ...life, pull: life.pull?.state, saidAt: undefined },
        agent: agent && [agent.status, agent.completed],
      };
    }),
  });
}

// The page shows something that the owner can decide about this step.
const isShown = (step: Step, world: PlanWorld): boolean => {
  const { state } = step;
  const id = step.launch.requestId;
  const { run } = lifeOf(id, world);
  if (needsOwner(state) || state.kind === "ready" || isOver(state)) return true;
  if (hasStarted(state))
    return (
      ["you", "stopped", "ready", "asks"].includes(run!) ||
      agentOf(id, world)?.status === "waiting"
    );
  // It waits for a step, which then says it.
  return step.after.some(({ step: key }) => {
    const before = planOf(world).steps.find((s) => s.key === key);
    return !!before && !isOver(before.state);
  });
};

export const isSilent = (world = now()) =>
  planOf(world).state.kind === "running" &&
  // The page says it of the whole project, once its tools answered.
  !(world.gone && world.outage !== "tool") &&
  planOf(world).steps.some((s) => !isShown(s, world));

// What the engines of the workflows, of the designs and of the results do after 14 days,
// which the other tests prove.
export function letOthersEnd() {
  const { lives } = now();
  set({
    lives: Object.fromEntries(
      Object.entries(lives).map(([id, life]) => [
        id,
        {
          ...life,
          ...((life.run === "code" || life.run === "review") &&
            !life.back && { run: "stopped" as const }),
          ...((life.design === "working" || life.design === "lead") && {
            design: "you" as const,
          }),
          ...(life.back && { back: "you" as const }),
          ...(life.end === "open" && { end: "asks" as const }),
        },
      ]),
    ),
  });
}

type Line = (world: PlanWorld) => boolean;

const inState =
  (kind: StepState["kind"]): Line =>
  (world) =>
    planOf(world).steps.some((s) => s.state.kind === kind);

// Reached by at least one of the kinds.
export const stepStates = covers<StepState["kind"]>()({
  waiting: inState("waiting"),
  stopped: inState("stopped"),
  unconfirmed: { left: "only a tool that does not answer a start gives it" },
  working: inState("working"),
  review: inState("review"),
  ready: inState("ready"),
  done: inState("done"),
  held: inState("held"),
  left: inState("left"),
} satisfies Record<StepState["kind"], Line | { left: string }>);

const waitsUntil =
  (until: Until): Line =>
  (world) =>
    planOf(world).steps.some(
      (s) => hasStarted(s.state) && s.after.some((a) => a.until === until),
    );

export const untils = covers<Until>()({
  finished: waitsUntil("finished"),
  code: waitsUntil("code"),
  merged: waitsUntil("merged"),
} satisfies Record<Until, Line>);
