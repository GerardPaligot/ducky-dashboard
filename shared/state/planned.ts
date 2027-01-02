import { botOf } from "../bots.ts";
import { assignedTaskIds, linksTask, repositoryOf, taskIds } from "../links.ts";
import { nobodyThere } from "../plans.ts";
import { needsOwner, progressOf } from "../progress.ts";
import { type Agent } from "../schema/agents.ts";
import { type Plan, type PlanState } from "../schema/plans.ts";
import { profileOf } from "../schema/profiles.ts";
import { type PR } from "../schema/pulls.ts";
import { type ShownRoadmap, type ShownStep } from "../schema/roadmaps.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type Task } from "../schema/tasks.ts";
import { orchestratorNames } from "../schema/tools.ts";
import { type NextMate } from "./step-row.ts";
import { namesOf, startsWhen, waitsBetween } from "./steps.ts";
import { type ChiefAtWork } from "./talks.ts";
import { byProgress, type Entry } from "./work.ts";

// Only the overview has the plans, the bots and the launches of every project, so
// `overview` is always that one.

const repositoryFor = ({ request }: Plan, { projects }: Snapshot) =>
  projects?.find((p) => p.id === request.projectId)?.repository.toLowerCase();

// A pull request of the project of a plan. Numbers repeat across repositories.
export function pullFor(
  plan: Plan,
  number: number,
  overview: Snapshot,
  pulls: PR[],
) {
  const repository = repositoryFor(plan, overview);
  return repository
    ? pulls.find(
        (p) => p.number === number && repositoryOf(p.url) === repository,
      )
    : undefined;
}

// The planned agents of a task, also those for one of its pull requests. One that
// started is already among `agents`, the agents that the page shows for this task.
export function plansOf(
  task: Pick<Task, "id" | "prUrls">,
  agents: Agent[],
  overview: Snapshot,
  pulls: PR[],
) {
  return (overview.plans?.list ?? []).filter((plan) => {
    const ids = [plan.id, plan.request.designer?.requestId];
    if (agents.some((a) => a.launchId && ids.includes(a.launchId)))
      return false;
    const { prNumber, taskId } = plan.request;
    if (taskId === task.id || plan.taskIds?.includes(task.id)) return true;
    const pr = prNumber && pullFor(plan, prNumber, overview, pulls);
    return !!pr && linksTask(pr, task);
  });
}

// A step of a plan of the Chief of Staff that did not start. Its ID is the one of its
// launch, as for an agent that the owner planned alone.
export type PlannedStep = {
  id: string;
  state: PlanState;
  step: ShownStep;
  roadmap: ShownRoadmap;
};

export type Planned = Plan | PlannedStep;

export const isStep = (planned: Planned): planned is PlannedStep =>
  "step" in planned;

// The steps for a task in the plans that run. The owner approved nothing in the others.
export const stepsOf = (
  task: Pick<Task, "id">,
  agents: Agent[],
  { roadmaps }: Snapshot,
) =>
  (roadmaps ?? []).flatMap((roadmap) =>
    roadmap.state.kind !== "running"
      ? []
      : roadmap.steps.flatMap((step): PlannedStep[] => {
          const { launchId: id, state, taskId } = step;
          return taskId === task.id &&
            (state.kind === "waiting" ||
              state.kind === "stopped" ||
              state.kind === "unconfirmed") &&
            !agents.some((a) => a.launchId === id)
            ? [{ id, state, step, roadmap }]
            : [];
        }),
  );

// What is planned on a task, before another agent starts there.
export function plannedOn(
  task: Pick<Task, "id" | "prUrls"> | undefined,
  overview: Snapshot,
  pulls: PR[],
): Planned[] {
  if (!task) return [];
  const agents = overview.agents.filter((a) =>
    taskIds(a, overview).includes(task.id),
  );
  return [
    ...plansOf(task, agents, overview, pulls),
    ...stepsOf(task, agents, overview),
  ];
}

// The other steps of its plan have only a title here, because no number is on screen.
export const namesFor = ({ roadmap }: PlannedStep) =>
  namesOf([], roadmap.steps);

const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// The planned agents that still wait for an item. A merge can also complete tasks.
export function plansAfter(
  entry: Entry,
  overview: Snapshot,
  completes: string[] = [],
) {
  const { kind, value } = entry;
  const tasks = kind === "Task" ? [value.id, ...completes] : completes;
  return (overview.plans?.list ?? []).filter((plan) => {
    if (plan.state.kind !== "waiting" || plan.afterOthers) return false;
    const { condition } = plan;
    switch (condition.type) {
      case "agent":
        return kind === "Agent" && value.id === condition.id;
      case "pr":
        return (
          kind === "PR" && pullFor(plan, condition.number, overview, [value])
        );
      case "task":
        return tasks.some((id) => sameId(id, condition.id));
    }
  });
}

export function botOfPlan(plan: Planned, { bots }: Snapshot) {
  const id = isStep(plan) ? plan.step.botId : plan.request.bot?.id;
  return bots?.find((b) => b.id === id);
}

export const nameOfPlan = (plan: Planned, overview: Snapshot) =>
  botOfPlan(plan, overview)?.name ??
  (isStep(plan)
    ? "A teammate that was deleted"
    : `“${profileOf(plan.request.profile).use}”`);

// The page does not have the launch of a step, only its teammate.
export const toolOfPlan = (plan: Planned, overview: Snapshot) =>
  isStep(plan)
    ? botOfPlan(plan, overview)?.settings.orchestrator
    : plan.request.orchestrator;

// What a planned agent waits for, as "#31 is merged". `title` says more where there is
// room for it.
export function awaitedOf(
  { awaited, condition }: Plan,
  { assignments, bots }: Snapshot,
): { name: string; title?: string; happens: string } {
  switch (condition.type) {
    case "agent":
      return {
        name: botOf(condition.id, assignments, bots)?.name ?? awaited,
        happens: "finishes",
      };
    case "pr":
      return {
        name: "#" + condition.number,
        title: awaited,
        happens: "is merged",
      };
    case "task":
      return { name: awaited, happens: "is completed" };
  }
}

// Where a planned agent is, in a few words.
export function planSummary(plan: Planned, overview: Snapshot) {
  const name = nameOfPlan(plan, overview);
  const { state } = plan;
  const tool = toolOfPlan(plan, overview);
  const starts = () => {
    if (isStep(plan)) {
      const { roadmap, step } = plan;
      return startsWhen(
        ...([step.after, namesFor(plan)] as const),
        waitsBetween(step, roadmap.projectId, overview),
      );
    }
    if (plan.afterOthers) return "Starts when " + nobodyThere;
    const { name: awaited, happens } = awaitedOf(plan, overview);
    return `Starts when ${awaited} ${happens}`;
  };
  switch (state.kind) {
    case "waiting":
      return {
        label: name + " is planned",
        detail: starts(),
      };
    case "stopped":
      return {
        label: name + (state.asks ? " needs your choice" : " did not start"),
        detail: state.reason,
      };
    case "unconfirmed":
      return {
        label: name + " may have started",
        detail: tool ? `Check ${orchestratorNames[tool]}` : state.reason,
      };
  }
}

// What warns of it before another agent starts on its task.
export function plannedNote(plan: Planned, overview: Snapshot) {
  const { detail, label } = planSummary(plan, overview);
  const { state } = plan;
  // A step already names the task that it waits for.
  const title =
    isStep(plan) || plan.afterOthers
      ? undefined
      : awaitedOf(plan, overview).title;
  const asks = state.kind === "stopped" && state.asks;
  const waits = state.kind === "waiting";
  return [
    `${label}${asks ? "" : " for this task"}.`,
    `${detail.replace(/\.$/, "")}${waits && title ? ` (${title})` : ""}.`,
    ...(waits && overview.plans?.paused ? ["Planned starts are paused."] : []),
  ].join(" ");
}

export type Teammate =
  | { kind: "agent"; agent: Agent }
  | { kind: "plan"; plan: Planned }
  | { kind: "chief"; chief: ChiefAtWork }
  // Of a step of a plan.
  | { kind: "next"; next: NextMate };

const rowLimit = 3;

function rank(mate: Teammate) {
  switch (mate.kind) {
    case "plan":
      return mate.plan.state.kind === "waiting" ? 2 : 0;
    case "chief":
      return mate.chief.words.tone === "waiting" ? 0 : 1;
    case "next":
      if (mate.next.tone === "waiting") return 0;
      return mate.next.tone === "running" ? 1 : 2;
    case "agent":
      if (needsOwner(mate.agent)) return 0;
      return progressOf(mate.agent).kind === "working" ? 1 : 3;
  }
}

// The agents of each task, without those that only have a similar name.
export function workersOf(view: Snapshot) {
  const workers = new Map<string, Agent[]>();
  for (const agent of view.agents)
    for (const id of assignedTaskIds(agent, view))
      workers.set(id, [...(workers.get(id) ?? []), agent]);
  return workers;
}

const updated = ({ updatedAt }: Agent) => Date.parse(updatedAt) || 0;

// Who a row of the list shows, those that need the owner first, and how many it leaves
// out. The finished agents are only counted, unless there is nobody else.
export function teammatesOf(
  agents: Agent[],
  plans: Planned[],
  { chief, next = [] }: { chief?: ChiefAtWork; next?: NextMate[] } = {},
) {
  const { left, finished } = byProgress(agents);
  const all = [
    ...(chief ? [{ kind: "chief", chief } as const] : []),
    ...left.map((agent): Teammate => ({ kind: "agent", agent })),
    ...plans.map((plan): Teammate => ({ kind: "plan", plan })),
    ...next.map((mate): Teammate => ({ kind: "next", next: mate })),
  ].sort((a, b) => rank(a) - rank(b));
  if (!all.length && finished.length) {
    const [agent] = finished.toSorted((a, b) => updated(b) - updated(a));
    const latest: Teammate = { kind: "agent", agent };
    return { shown: [latest], more: 0, finished: finished.length - 1 };
  }
  return {
    shown: all.slice(0, rowLimit),
    more: Math.max(0, all.length - rowLimit),
    finished: finished.length,
  };
}

// The planned agents of a checkout with a reviewer whose condition changes. A step of an
// approved plan keeps what its card showed, and is not in this list.
export const reviewedOtherwise = (
  sourceId: string,
  // The bots whose condition changes.
  rules: string[] = [],
  { plans, projects = [] }: Pick<Snapshot, "plans" | "projects">,
) =>
  (plans?.list ?? []).filter(
    ({ always = [], request: { projectId, workflow }, state }) =>
      state.kind !== "unconfirmed" &&
      projects.find((p) => p.id === projectId)?.sourceId === sourceId &&
      workflow?.review?.some(
        ({ bot }) => bot && rules.includes(bot.id) && !always.includes(bot.id),
      ),
  );
