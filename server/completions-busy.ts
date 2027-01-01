// What else is planned or works on the task of a result, so that the task stays open.
import { talkJob } from "../shared/talks.ts";
import { justLaunched } from "../shared/launch.ts";
import { pullsProblem, taskPRs } from "../shared/links.ts";
import { isOver as isStepOver } from "../shared/roadmaps.ts";
import { type Completion } from "../shared/schema/completions.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { pausedReason } from "../shared/services.ts";
import { waitingDesigns } from "./decisions.ts";
import { hiddenIn } from "./linked.ts";
import { silent } from "./slots.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { noCode } from "./turns.ts";
import { type ReadProject } from "./project-read.ts";

// What ends: a result, or the end of a task that Ducky marks as done.
type Work = Pick<Completion, "id" | "projectId" | "taskId">;

// `yours` when it has no limit: the owner has to act or paused it, or the other work has a limit
// of its own.
type Busy = { hold: { note: string; busy?: true }; yours: boolean };

export function createBusy({
  readProject,
  services,
  stores,
}: {
  // What the pages share.
  readProject: ReadProject;
  services: Pick<Services, "readOpenPRs">;
  stores: Pick<
    Stores,
    "designs" | "plans" | "projects" | "roadmaps" | "splits" | "workflows"
  >;
}) {
  const { plans, projects, roadmaps, splits, workflows } = stores;

  // The other launches for the same task.
  const others = ({ id, projectId, taskId }: Work) =>
    projects
      .allAssignments()
      .filter(
        (a) =>
          a.taskId === taskId &&
          a.projectId === projectId &&
          a.requestId !== id &&
          a.workflow !== id &&
          !a.existingAgentId &&
          a.profile !== talkJob &&
          a.status !== "failed",
      );

  // What else is planned or works on the task, so that it stays open.
  async function whyBusy(
    value: Work,
    project: DuckyProject,
    catalog: Catalog,
    read?: () => Promise<Snapshot>,
  ): Promise<Busy | undefined> {
    const { id, taskId } = value;
    const paused = pausedReason(project, "code");
    const busy = (note: string, yours = true): Busy => ({
      hold: { note, busy: true },
      yours: yours || !!paused,
    });
    if (
      roadmaps
        .list()
        .some(
          (r) =>
            r.state.kind === "running" &&
            r.steps.some(
              (s) =>
                s.launch.taskId === taskId &&
                s.launch.requestId !== id &&
                !isStepOver(s.state),
            ),
        )
    )
      return busy("Another step of the plan is about this task.");
    if (
      plans
        .list()
        .some((p) => p.request.taskId === taskId && !projects.assignment(p.id))
    )
      return busy("An agent is planned on this task.");
    // Its own end comes when its sub tasks are over.
    const split = splits.openOf(taskId);
    if (split && split.propose?.launch.requestId !== id)
      return busy("This task is being split.");
    // Its builder starts, or goes on, after the approval.
    if (waitingDesigns(stores).some((d) => d.taskId === taskId))
      return busy("A design of this task is not decided.");
    if (
      workflows
        .runs()
        .some((r) => r.taskId === taskId && r.id !== id && !r.dismissed)
    )
      return busy("Another workflow of this task is not finished.");
    const agentOf = (a: Assignment) =>
      catalog.agents.find(
        (x) => x.id === a.agentId || x.launchId === a.requestId,
      );
    const atWork = others(value).flatMap((a) => {
      const status = agentOf(a)?.status ?? (justLaunched(a) && "running");
      return status === "running" || status === "waiting" ? [status] : [];
    });
    // A workflow of its own was seen above, so this one has no limit.
    if (atWork.length)
      return busy(
        "Another agent works on this task.",
        atWork.includes("waiting"),
      );
    if (
      others(value).some(
        (a) =>
          !agentOf(a) &&
          !a.ended &&
          (silent(catalog, a.orchestrator) || hiddenIn(projects, catalog, a)),
      )
    )
      return busy("Ducky cannot check another agent of this task.", false);
    if (paused) return { hold: { note: paused }, yours: true };
    // The check of one work has read its project already.
    const data = await (
      read ? read() : readProject(project.id).then((r) => r.data)
    ).catch(() => undefined);
    if (!data || pullsProblem(data.errors, project.repository))
      return { hold: { note: noCode }, yours: false };
    // The pages leave out the ones of other people.
    const open = await services
      .readOpenPRs(project.repository)
      .catch(() => undefined);
    if (!open) return { hold: { note: noCode }, yours: false };
    const [pull] = taskPRs(taskId, {
      tasks: data.tasks,
      prs: [...data.prs, ...open],
    });
    if (pull) return busy(`#${pull.number} is open for this task.`);
  }

  return { others, whyBusy };
}
