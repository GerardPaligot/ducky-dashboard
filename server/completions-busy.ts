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

export function createBusy({
  recent,
  services,
  stores,
}: {
  // What the pages share.
  recent: () => Promise<Snapshot>;
  services: Pick<Services, "readOpenPRs">;
  stores: Pick<
    Stores,
    "designs" | "plans" | "projects" | "roadmaps" | "workflows"
  >;
}) {
  const { plans, projects, roadmaps, workflows } = stores;

  // The other launches for the same task.
  const others = ({ id, projectId, taskId }: Completion) =>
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
    value: Completion,
    project: DuckyProject,
    catalog: Catalog,
  ): Promise<{ note: string; busy?: true } | undefined> {
    const { id, taskId } = value;
    const busy = (note: string) => ({ note, busy: true as const });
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
    if (
      others(value).some((a) => {
        const agent = agentOf(a);
        return agent
          ? ["running", "waiting"].includes(agent.status)
          : justLaunched(a);
      })
    )
      return busy("Another agent works on this task.");
    if (
      others(value).some(
        (a) =>
          !agentOf(a) &&
          !a.ended &&
          (silent(catalog, a.orchestrator) || hiddenIn(projects, catalog, a)),
      )
    )
      return busy("Ducky cannot check another agent of this task.");
    const paused = pausedReason(project, "code");
    if (paused) return { note: paused };
    const data = await recent().catch(() => undefined);
    if (!data || pullsProblem(data.errors, project.repository))
      return { note: noCode };
    // The pages leave out the ones of other people.
    const open = await services
      .readOpenPRs(project.repository)
      .catch(() => undefined);
    if (!open) return { note: noCode };
    const [pull] = taskPRs(taskId, {
      tasks: data.tasks,
      prs: [...data.prs, ...open],
    });
    if (pull) return busy(`#${pull.number} is open for this task.`);
  }

  return { others, whyBusy };
}
