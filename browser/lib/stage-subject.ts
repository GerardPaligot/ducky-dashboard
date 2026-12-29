import { hasCode } from "../../shared/tasks.ts";
import { isOpen } from "../../shared/designs.ts";
import { goalOf } from "../../shared/goals.ts";
import { pullsProblem, taskIds, taskPRs } from "../../shared/links.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type ShownCompletion } from "../../shared/schema/completions.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type ShownGoal } from "../../shared/schema/goals.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownTalk } from "../../shared/schema/talks.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { talkJob, talkOfTask, talkOfWork } from "../../shared/talks.ts";
import { mergerOf } from "../../shared/workflows-deciders.ts";
import { agentsOf } from "../../shared/workflows-runs.ts";
import { pullMerged } from "../../shared/workflows-words.ts";
import { plansOf, stepsOf, type Planned } from "./planned.ts";
import { designOf, runOf } from "./work.ts";

// Everything that is known about one piece of work. Without `taskId`, it is a repair or the
// rules of a project.
export type Subject = {
  taskId?: string;
  // Absent when the lists do not have it.
  task?: Task;
  // The one that holds its costs and its results.
  project?: DuckyProject;
  run?: ShownRun;
  design?: ShownDesign;
  // What the bot that writes its code understood, as long as the code is not merged.
  goal?: ShownGoal;
  // What each bot of the task understood, the latest first.
  goals: ShownGoal[];
  // How its last agent without a pull request ended.
  completion?: ShownCompletion;
  // The results before it, the latest first.
  earlier: ShownCompletion[];
  agents: Agent[];
  // Its conversation with the Chief of Staff, and the agent of it. It is none of `agents`,
  // because it does no work on the task.
  talk?: ShownTalk;
  talker?: Agent;
  prs: PR[];
  plans: Planned[];
  // The launches without an agent.
  missing: Assignment[];
  // What the page shows: a project, or the overview.
  view: Snapshot;
  // Only this one has the workflows, the plans, the bots and the designs.
  overview: Snapshot;
  busy: Set<string>;
};

export const sameUrl = (a: string, b?: string) =>
  a.toLowerCase() === b?.toLowerCase();

// Only a workflow, a design or a result can be about a task that no list has.
export function subjectOf(
  about:
    | { task: Task }
    | { run: ShownRun }
    | { design: ShownDesign }
    | { completion: ShownCompletion },
  from: Pick<Subject, "view" | "overview" | "busy" | "project"> & {
    pulls: PR[];
  },
): Subject {
  const { overview, pulls, view } = from;
  const own = "run" in about ? about.run : undefined;
  const drawn = "design" in about ? about.design : undefined;
  const ended = "completion" in about ? about.completion : undefined;
  const taskId =
    "task" in about ? about.task.id : (own ?? drawn ?? ended)!.taskId;
  const task =
    "task" in about ? about.task : view.tasks.find((t) => t.id === taskId);
  const run = own ?? (taskId ? runOf(taskId, overview) : undefined);
  const ids = run && agentsOf(run, overview.assignments);
  const agents = view.agents.filter((a) =>
    taskId
      ? taskIds(a, view).includes(taskId)
      : ids?.has(a.id) && a.talk === undefined,
  );
  const talk = taskId
    ? talkOfTask(overview.talks, taskId)
    : run && talkOfWork(overview.talks, run.id);
  // The final checks are messages in it, so these launches are no other agents.
  const talks = new Set(
    (view.assignments ?? []).flatMap((a) =>
      a.profile === talkJob ? [a.requestId, a.agentId] : [],
    ),
  );
  const results = (overview.completions ?? [])
    .filter((c) => c.taskId === taskId)
    .toReversed();
  const completion = ended ?? results.at(0);
  const plans = task
    ? [
        ...plansOf(task, agents, overview, pulls),
        ...stepsOf(task, agents, overview),
      ]
    : [];
  const design = drawn ?? (taskId ? designOf(taskId, overview) : undefined);
  const isPast =
    task?.completed || (run && isLanded(run)) || (design && isOpen(design));
  return {
    ...{ taskId, task, run, agents, plans, view, overview },
    ...{ busy: from.busy, project: from.project, talk },
    talker: talk && overview.agents.find((a) => a.id === talk.agentId),
    design,
    goal: taskId && !isPast ? goalIn(taskId, overview) : undefined,
    goals: (overview.goals ?? [])
      .filter((g) => g.taskId === taskId)
      .toReversed(),
    completion,
    earlier: results.filter((c) => c.id !== completion?.id),
    prs: taskId
      ? taskPRs(taskId, view)
      : pulls.filter((p) => sameUrl(p.url, run?.pull?.url)),
    missing: (view.assignments ?? []).filter(
      (a) =>
        !!taskId &&
        a.taskId === taskId &&
        !talks.has(a.requestId) &&
        // A message that nobody confirmed has only the second one.
        ![a.agentId, a.existingAgentId].some((id) => id && talks.has(id)) &&
        !agents.some(({ id }) => id === a.agentId) &&
        // Its plan says more about a start that is not confirmed.
        !plans.some((p) => p.id === a.requestId),
    ),
  };
}

// Without a workflow, only its turn says that the bot still writes the code.
function goalIn(taskId: string, overview: Snapshot) {
  const goal = goalOf(taskId, overview);
  if (!goal?.open) return goal;
  const { agents, assignments, workflows } = overview;
  const launch = assignments?.find((a) => a.requestId === goal.id);
  const agent = agents.find((a) => a.id === launch?.agentId);
  const open =
    !!workflows?.runs?.some((r) => r.id === goal.id) ||
    ["running", "waiting"].includes(agent?.status ?? "");
  return { ...goal, open };
}

// Its pull request is merged, or its work stays on this Mac and is done.
export const isLanded = (run: ShownRun) =>
  !!mergerOf(run) ||
  !!run.local?.done ||
  (run.state.kind === "stopped" && run.state.reason === pullMerged);

// The owner took it away, or a new one or a new design took its place.
export const live = ({ design, run }: Subject) =>
  run && (isLanded(run) || !(run.dismissed || (design && isOpen(design))))
    ? run
    : undefined;

export const starting = ({ missing }: Subject) =>
  missing.filter((a) => a.status === "pending" || a.status === "uncertain");

// A project without a code service has no pull request that could be missing.
export const unreadPulls = ({ project, view }: Subject) =>
  project && !hasCode(project) ? undefined : pullsProblem(view.errors);
