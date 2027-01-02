// The work of a task as its page shows it, for what the owner asks about it in a terminal.
import { adviceText, recommendationOf } from "../../shared/asking.ts";
import { finalAnswer } from "../../shared/workflows-runs.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { hasCode } from "../../shared/tasks.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { partOfTask, splitOf } from "../../shared/splits.ts";
import { subjectOf } from "../../shared/state/stage-subject.ts";
import { busyTasks, designOf, runOf } from "../../shared/state/work.ts";
import { isOpen } from "../../shared/designs.ts";
import { type Context } from "../context.ts";
import { Refusal } from "../refusal.ts";
import { startFacts } from "../start-facts.ts";
import { type Confirmation } from "../storage/confirmations.ts";
import { taskIdOf, taskTitle } from "./common.ts";

// What the page offers for this task, or for one agent when the owner gave its ID.
export async function workOf(
  ducky: Context,
  project: DuckyProject,
  wanted: string,
) {
  const reads = startFacts(ducky);
  const overview = await reads.overview();
  const view = await reads.project(project.id, overview);
  const { designs = [], splits = [], workflows } = overview;
  const isHere = ({ projectId }: { projectId?: string }) =>
    projectId === project.id;
  const agent = view.agents.find((a) => a.id === wanted);
  if (agent)
    return {
      ...{ overview, agents: [agent], title: agent.title },
      ...{ run: undefined, design: undefined, split: undefined },
      ...{ subject: undefined, part: undefined, taskId: agent.taskId },
    };
  // A task can leave its list while its work goes on.
  const known = [
    ...view.tasks.map((t) => t.id),
    ...[...designs, ...splits, ...(workflows?.runs ?? [])]
      .filter(isHere)
      .flatMap((w) => w.taskId ?? []),
    ...splits.filter(isHere).flatMap((s) => s.parts.map((p) => p.taskId)),
  ];
  const taskId = taskIdOf(
    [...new Set(known)].map((id) => ({ id })),
    wanted,
  );
  const task = view.tasks.find((t) => t.id === taskId);
  const found = runOf(taskId, overview);
  const drawn = designOf(taskId, overview);
  const split = splitOf(taskId, splits);
  const part = partOfTask(taskId, splits);
  const about = task
    ? { task }
    : found
      ? { run: found }
      : drawn && { design: drawn };
  const other = [found, drawn, split, part?.split].find((w) => w && !isHere(w));
  if (other)
    throw new Refusal(
      409,
      "The work of this task is in another project. Give that one with --project.",
    );
  if (!about && !split && !part)
    throw new Refusal(404, "Ducky knows no work on this task.");
  const subject =
    about &&
    subjectOf(about, {
      ...{ view, overview, project, busy: busyTasks(view, overview) },
      pulls: hasCode(project) ? view.prs : [],
    });
  const title =
    task?.title ?? found?.title ?? drawn?.title ?? split?.title ?? "";
  return {
    ...{ overview, subject, taskId, split, part },
    title: taskTitle({ id: taskId, title }),
    agents: subject?.agents ?? [],
    run: found,
    design: drawn && isOpen(drawn) ? drawn : undefined,
  };
}

export type WorkOf = Awaited<ReturnType<typeof workOf>>;

// The only one of several agents. The reason gives their IDs, so the owner can choose.
export function onlyAgent(agents: Agent[], command: string) {
  if (agents.length < 2) return agents.at(0);
  const list = agents.map(({ id, title }) => `${title} (${id})`).join(", ");
  throw new Refusal(
    409,
    `Several agents fit. Give the ID of one in place of the task, as in ducky ${command} <ID>: ${list}.`,
  );
}

// The question of the last final check, with what its page puts in the field of the answer.
export function questionOf(run?: ShownRun) {
  const asks = run && finalAnswer(run);
  if (asks?.kind !== "asks") return;
  const advice = recommendationOf(run!);
  return [
    `The final check asks you: ${asks.question ?? asks.reason}`,
    ...(advice ? [adviceText(advice)] : []),
    "Write your answer after the task, with ducky message.",
  ].join(" ");
}

// What the record of a launch says about a lost answer.
export const launchEnd = (launch?: Pick<Assignment, "status">) =>
  launch?.status === "started"
    ? ("done" as const)
    : !launch || launch.status === "failed"
      ? ("nothing" as const)
      : undefined;

export const ofWork = ({ seen }: Confirmation): Record<string, string> =>
  seen.task ? { task: seen.task } : {};
