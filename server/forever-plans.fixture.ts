// A small world for the tests that follow the stories of a plan. What its steps wait for, how
// each one goes on and what the owner does are the real functions. What a workflow or a design
// can become is a short list here, because they have worlds of their own.
import { hasStarted, isOver, needsOwner, topicOf } from "../shared/roadmaps.ts";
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
import { heldUntil } from "./slots-rules.ts";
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

// `after` counts from one in its own plan, and `waits` in the other one.
type StepKind = {
  use: Use;
  after?: [number, Until][];
  waits?: [number, Until][];
};

export type PlanKind = {
  name: string;
  steps: StepKind[];
  // A second plan of the same project, which runs at the same time.
  other?: { steps: StepKind[] };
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

export const planId = uuid(400);
export const otherId = uuid(401);
const url = (number: number) => "https://github.com/example/app/pull/" + number;

// Those that the owner approved, also one that is stopped or that nobody sees any more.
export const plansOf = (world = now()) =>
  world.roadmaps.filter((r) => r.state.kind !== "proposed");
export const planOf = (world = now()) =>
  plansOf(world).find((r) => topicOf(r) === planId)!;
export const runningOf = (world = now()) =>
  plansOf(world).filter((r) => r.state.kind === "running");
const stepsOf = (world = now()) => plansOf(world).flatMap((r) => r.steps);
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
  const step = stepsOf().find((s) => s.launch.requestId === id);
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
const remove = (id: string) =>
  set({ roadmaps: now().roadmaps.filter((r) => r.id !== id) });

const roadmaps = strict<Stores["roadmaps"]>("roadmaps", {
  list: () => now().roadmaps,
  get: (id: string) => now().roadmaps.find((r) => r.id === id),
  of: () => ({
    approved: plansOf().filter((r) => !r.dismissed),
    answers: now().roadmaps.filter((r) => r.state.kind === "proposed"),
  }),
  save,
  remove,
  approve(value: Roadmap, revised?: string) {
    for (const id of [value.id, revised]) if (id) remove(id);
    set({ roadmaps: [...now().roadmaps, value] });
  },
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
  limits: { held: () => undefined, level: () => "normal" },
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
    const step = stepsOf().find((s) => s.launch.requestId === id)!;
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

export async function check({ following, preparing } = createEngine()) {
  await base.linkedAgents();
  const { isRead, loseWaits } = preparing.between;
  loseWaits(team.projectId);
  for (const plan of plansOf())
    if (plan.dismissed && !isRead(plan)) remove(plan.id);
  for (const { id } of runningOf()) await following.advance(id, catalog());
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
  // The steps of the second plan go on counting.
  const own = kind.steps.length;
  const planned = (given: StepKind[], before: number, plan: string): Step[] =>
    given.map(({ after = [], use, waits }, i) => ({
      ...{ key: "step-" + (before + i + 1), botId: uuid(1), direction: "" },
      ...{ taskId: "example/app#" + (before + i + 1), changes: [] },
      ...{ reason: "It comes now.", url: "", since: at() },
      after: after.map(([n, until]) => ({
        step: "step-" + (before + n),
        until,
      })),
      afterPlans: waits?.map(([n, until]) => ({
        ...{ plan, step: "step-" + (before ? n : own + n), until },
      })),
      ...{ title: "Step " + (before + i + 1), state: { kind: "waiting" } },
      launch: launchOf(use, before + i + 1),
    }));
  const running = (id: string, steps: Step[]): Roadmap => ({
    ...{ id, projectId: team.projectId, createdAt: at() },
    ...{ version: "1", state: { kind: "running", at: at() }, steps },
  });
  set({
    roadmaps: [
      running(planId, planned(kind.steps, 0, otherId)),
      ...(kind.other
        ? [
            {
              ...running(otherId, planned(kind.other.steps, own, planId)),
              name: "Other",
            },
          ]
        : []),
    ],
  });
}

export function keyOf(world = now()) {
  const plans = plansOf(world);
  if (!runningOf(world).length)
    return JSON.stringify(plans.map((r) => r.state.kind));
  const number = new Map<number, number>();
  return JSON.stringify({
    gone: !!world.gone,
    plans: plans.map((r) => [topicOf(r), r.state.kind, r.dismissed]),
    steps: stepsOf(world).map((step) => {
      const { after, afterPlans, again, finished } = step;
      const { key, launch, pull, state } = step;
      const unseen = !!step.unseenSince;
      const id = launch.requestId;
      const life = lifeOf(id, world);
      const agent = agentOf(id, world);
      if (life.pull && !number.has(life.pull.number))
        number.set(life.pull.number, number.size);
      if (isOver(state))
        return [key, state.kind, !!pull, finished, !!life.commit, life.run];
      return {
        ...{ key, after, afterPlans, again, finished, state: state.kind },
        lost: "lost" in state && state.lost,
        ...{ told: "told" in state && state.told, unseen },
        pull: pull && number.get(pull.number),
        life: { ...life, pull: life.pull?.state, saidAt: undefined },
        agent: agent && [agent.status, agent.completed],
      };
    }),
  });
}

// The page shows something that the owner can decide about this step.
const isShown = (step: Step, plan: Roadmap, world: PlanWorld): boolean => {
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
  const isOpen = (key: string, { steps }: Roadmap) =>
    steps.some((s) => s.key === key && !isOver(s.state));
  return (
    step.after.some((a) => isOpen(a.step, plan)) ||
    !!step.afterPlans?.some((a) =>
      runningOf(world).some((r) => topicOf(r) === a.plan && isOpen(a.step, r)),
    )
  );
};

export const isSilent = (world = now()) =>
  // The page says it of the whole project, once its tools answered.
  !(world.gone && world.outage !== "tool") &&
  runningOf(world).some((r) => r.steps.some((s) => !isShown(s, r, world)));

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
    stepsOf(world).some((s) => s.state.kind === kind);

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
    stepsOf(world).some(
      (s) => hasStarted(s.state) && s.after.some((a) => a.until === until),
    );

export const untils = covers<Until>()({
  finished: waitsUntil("finished"),
  code: waitsUntil("code"),
  merged: waitsUntil("merged"),
} satisfies Record<Until, Line>);

const waitsBetween =
  (until: Until): Line =>
  (world) =>
    stepsOf(world).some(
      (s) =>
        hasStarted(s.state) && s.afterPlans?.some((a) => a.until === until),
    );

const isLost: Line = (world) =>
  stepsOf(world).some(({ state }) => state.kind === "stopped" && state.lost);

// The waits for a step of the other plan.
export const between = covers<Until | "lost">()({
  finished: waitsBetween("finished"),
  code: waitsBetween("code"),
  merged: waitsBetween("merged"),
  lost: isLost,
} satisfies Record<Until | "lost", Line>);
