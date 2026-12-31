import { askingBlock } from "../blocked.ts";
import { completionOf, completionState } from "../completions.ts";
import { asksOwner, designLabel, isOpen, needsReview } from "../designs.ts";
import { justLaunched } from "../launch.ts";
import { taskPRs } from "../links.ts";
import { progressOf } from "../progress.ts";
import {
  hasStarted,
  isOver,
  mergeOf,
  needsOwner,
  stepLabel,
} from "../roadmaps.ts";
import { type Agent } from "../schema/agents.ts";
import { type Bot } from "../schema/bots.ts";
import { type PR } from "../schema/pulls.ts";
import { type ShownRoadmap, type ShownStep } from "../schema/roadmaps.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { finalAnswer } from "../workflows-runs.ts";
import { runLabel } from "../workflows-words.ts";
import {
  agentOfStep,
  afterSteps,
  type Names,
  nameBetween,
  openWaits,
  stepOfWork,
} from "./steps.ts";
import {
  agentEntry,
  designEntry,
  resultEntry,
  runEntry,
  taskEntry,
  type Entry,
} from "./work.ts";

// What the row of a step says, in a plan and on its task. `data` is always the overview,
// because only it has the workflows, the designs and the bots.

const runOfStep = ({ launchId }: ShownStep, { workflows }: Snapshot) =>
  workflows?.runs.find((r) => r.id === launchId);

const designOfStep = ({ launchId }: ShownStep, { designs }: Snapshot) =>
  designs?.find((d) => d.builder.requestId === launchId);

const resultOfStep = (
  { launchId, taskId }: ShownStep,
  { completions }: Snapshot,
) => {
  const last = completionOf(completions, taskId);
  return last?.id === launchId ? last : undefined;
};

// Nothing of it starts any more, or yet.
const isAtRest = ({ state }: ShownRoadmap) =>
  state.kind !== "running" && state.kind !== "proposed";

type StepNow = { text: string; tone: string; why?: string };

// The one state of a step: what happens now, or what it waits for.
export function nowOfStep(
  step: ShownStep,
  plan: ShownRoadmap,
  names: Names,
  data: Snapshot,
  pulls: PR[],
): StepNow {
  const { state } = step;
  const { label, tone } = stepLabel(step, pulls);
  switch (state.kind) {
    case "waiting":
      return {
        tone,
        text: isAtRest(plan)
          ? "Not started"
          : // The steps before it can be over while something else holds it back.
            (state.note ??
            afterSteps(
              ...([step, plan.steps, names] as const),
              openWaits(step, plan.projectId, data).map((w) => ({
                name: nameBetween(w, plan.projectId, data),
                until: w.until,
              })),
            )),
      };
    case "stopped":
    case "unconfirmed":
    case "held":
      // A plan that is over asks nothing.
      return isAtRest(plan) && !hasStarted(state)
        ? { tone: "idle", text: "Not started", why: state.reason }
        : { tone, text: label, why: state.reason };
    case "working":
    case "review": {
      const design = designOfStep(step, data);
      const run = runOfStep(step, data);
      // The same words as in the list of the tasks.
      const said =
        design && isOpen(design)
          ? designLabel(design)
          : run?.state.kind === "waiting"
            ? runLabel(run)
            : undefined;
      return said
        ? {
            ...{ tone: said.tone, text: said.label },
            // Its work is ready, so only this says what it waits for.
            why:
              run?.state.kind === "waiting" && run.state.step === "update"
                ? runLabel(run).detail
                : undefined,
          }
        : { tone, text: state.note ?? label };
    }
    case "ready": {
      const refusal = mergeOf(step, pulls)?.refusal;
      return {
        tone,
        text: refusal ? `Not ready to merge · ${refusal}` : label,
      };
    }
    default:
      return { tone, text: label };
  }
}

export type StepAction =
  | { kind: "merge"; pr: PR }
  // Where the owner answers. Without an entry, it is the task.
  | { kind: "answer"; entry?: Entry }
  // `missing` when there is none to read, so the owner decides how to go on.
  | { kind: "design"; missing: boolean }
  | { kind: "retry" }
  // What it waited for in another plan can no longer happen.
  | { kind: "lost" };

// What the owner can do about a step now. One that needs nothing has no action.
export function actionOfStep(
  step: ShownStep,
  plan: ShownRoadmap,
  data: Snapshot,
  pulls: PR[],
): StepAction | undefined {
  const { state } = step;
  if (state.kind === "ready") {
    const merge = state.here ? undefined : mergeOf(step, pulls);
    return merge && !merge.refusal
      ? { kind: "merge", pr: merge.pr }
      : undefined;
  }
  if (!needsOwner(state)) return;
  if (state.kind === "held") {
    const design = designOfStep(step, data);
    if (design && asksOwner(design)) return { kind: "answer" };
    if (design && needsReview(design))
      return { kind: "design", missing: design.state.kind === "missing" };
    const run = runOfStep(step, data);
    const result = resultOfStep(step, data);
    if (
      (run && (askingBlock(run) || finalAnswer(run)?.kind === "asks")) ||
      (result &&
        ["asks", "evaluated", "question"].includes(
          completionState(result).kind,
        ))
    )
      return { kind: "answer" };
    const agent = agentOfStep(step, data);
    if (agent?.status === "waiting" && progressOf(agent).kind === "answer")
      return { kind: "answer", entry: agentEntry(agent) };
  }
  if (plan.state.kind !== "running") return;
  return { kind: state.kind === "stopped" && state.lost ? "lost" : "retry" };
}

// What the time of a work depends on, with its step in a plan. `data` is the overview.
export function aboutWork(
  work: { taskId?: string; workId?: string },
  data: Snapshot,
  pulls: PR[],
) {
  const found = stepOfWork(work, data);
  return {
    ...work,
    step: found && {
      ...found,
      needsYou: !!actionOfStep(found.step, found.plan, data, pulls),
    },
  };
}

// The screen of a step. When no list has its task, it is the one of its work.
export function entryOfStep(
  step: ShownStep,
  tasks: Snapshot["tasks"],
  data: Snapshot,
): Entry | undefined {
  const task = tasks.find((t) => t.id === step.taskId);
  if (task) return taskEntry(task);
  const design = designOfStep(step, data);
  if (design && isOpen(design)) return designEntry(design);
  const run = runOfStep(step, data);
  if (run) return runEntry(run);
  const result = resultOfStep(step, data);
  return result && resultEntry(result);
}

// The open pull requests of its task, and its own one, which stays after its merge. It is
// only a link when no list has it.
export function pullsOfStep(
  { pull, taskId }: ShownStep,
  view: Snapshot,
  pulls: PR[],
): { prs: PR[]; link?: { number: number; url: string } } {
  const prs = taskPRs(taskId, view);
  if (!pull || prs.some((p) => p.url === pull.url)) return { prs };
  const own = pulls.find((p) => p.url === pull.url);
  return own ? { prs: [own, ...prs] } : { prs, link: pull };
}

// Someone of a step that no agent in the lists stands for: a bot that comes later, or one
// whose agent is gone from its tool.
export type NextMate = {
  id: string;
  // Absent once it was deleted.
  bot?: Bot;
  label: string;
  tone?: string;
  planned: boolean;
};

const plannedLabels = {
  stopped: { label: "Did not start", tone: "waiting" },
  unconfirmed: { label: "May have started", tone: "waiting" },
};

// Who works on its task, with its own agent when only the overview has it. The page of a
// project and the overview are not read at the same moment.
export function agentsOfStep(
  { launchId }: ShownStep,
  workers: Agent[],
  data: Snapshot,
): Agent[] {
  const own = data.agents.find((a) => a.launchId === launchId);
  return own && !workers.some((a) => a.id === own.id)
    ? [own, ...workers]
    : workers;
}

// `agents` are those of its task that the page shows.
export function nextOfStep(
  step: ShownStep,
  plan: ShownRoadmap,
  agents: Agent[],
  data: Snapshot,
): NextMate[] {
  const { botId, designerId, finished, launchId, state } = step;
  const { assignments = [], bots } = data;
  const find = (id?: string) => bots?.find((b) => b.id === id);
  const builder = { id: launchId, bot: find(botId) };
  const design = designOfStep(step, data);
  const record = assignments.find((a) => a.requestId === launchId);
  const isHere = (id?: string, agentId?: string) =>
    [...agents, ...data.agents].some(
      (a) => (!!id && a.launchId === id) || a.id === agentId,
    );
  if (state.kind === "left" || isHere(launchId, record?.agentId)) return [];
  const later = {
    label: isAtRest(plan) ? "Not started" : "Planned",
    planned: true,
  };
  if (!hasStarted(state)) {
    // The first one says what became of the start.
    const first =
      state.kind === "stopped" && state.asks
        ? { ...plannedLabels.stopped, label: "Needs your choice" }
        : state.kind === "stopped" || state.kind === "unconfirmed"
          ? plannedLabels[state.kind]
          : later;
    // The page can show its agent before the plan says that it started.
    const draws =
      !!designerId && !(design && isHere(design.id, design.designer.agentId));
    return draws
      ? [
          {
            ...{ id: "design-" + launchId, bot: find(designerId) },
            ...{ ...later, ...first },
          },
          { ...builder, ...later },
        ]
      : [{ ...builder, ...later, ...(designerId ? {} : first) }];
  }
  if (!record && design && design.state.kind !== "stopped")
    return [{ ...builder, ...later }];
  if (finished || isOver(state))
    return agents.length
      ? []
      : [{ ...builder, label: "Finished", planned: false }];
  // A tool can list a new agent late.
  if (record && !record.listed && justLaunched(record))
    return [{ ...builder, label: "Starting", tone: "running", planned: false }];
  return [
    { ...builder, label: "Unavailable", tone: "waiting", planned: false },
  ];
}
