import { botOf } from "../../shared/bots.ts";
import { linksTask, repositoryOf } from "../../shared/links.ts";
import { needsOwner, progressOf } from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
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
    if (agents.some((a) => a.launchId === plan.id)) return false;
    const { prNumber, taskId } = plan.request;
    if (taskId === task.id || plan.taskIds?.includes(task.id)) return true;
    const pr = prNumber && pullFor(plan, prNumber, overview, pulls);
    return !!pr && linksTask(pr, task);
  });
}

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
    if (plan.state.kind !== "waiting") return false;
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

export const botOfPlan = ({ request }: Plan, { bots }: Snapshot) =>
  bots?.find((b) => b.id === request.bot?.id);

export const nameOfPlan = (plan: Plan, overview: Snapshot) =>
  botOfPlan(plan, overview)?.name ?? `“${profileOf(plan.request.profile).job}”`;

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
export function planSummary(plan: Plan, overview: Snapshot) {
  const name = nameOfPlan(plan, overview);
  const { state, request } = plan;
  const { name: awaited, happens } = awaitedOf(plan, overview);
  switch (state.kind) {
    case "waiting":
      return {
        label: name + " is planned",
        detail: `Starts when ${awaited} ${happens}`,
      };
    case "stopped":
      return { label: name + " did not start", detail: state.reason };
    case "unconfirmed":
      return {
        label: name + " may have started",
        detail: `Check ${orchestratorNames[request.orchestrator]}`,
      };
  }
}

export type Teammate =
  { kind: "agent"; agent: Agent } | { kind: "plan"; plan: Plan };

const rowLimit = 3;

function rank(mate: Teammate) {
  if (mate.kind === "plan") return mate.plan.state.kind === "waiting" ? 2 : 0;
  if (needsOwner(mate.agent)) return 0;
  return progressOf(mate.agent).kind === "working" ? 1 : 3;
}

const updated = ({ updatedAt }: Agent) => Date.parse(updatedAt) || 0;

// Who a row of the list shows, those that need the owner first, and how many it leaves
// out. The finished agents are only counted, unless there is nobody else.
export function teammatesOf(agents: Agent[], plans: Plan[]) {
  const { left, finished } = byProgress(agents);
  const all = [
    ...left.map((agent): Teammate => ({ kind: "agent", agent })),
    ...plans.map((plan): Teammate => ({ kind: "plan", plan })),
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
