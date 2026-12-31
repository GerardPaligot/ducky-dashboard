// The click that refines a task first. It checks what the launch form and the planner check, and
// then only saves the split.
import { randomUUID } from "node:crypto";
import { firstOf } from "../shared/launch.ts";
import { taskPRs } from "../shared/links.ts";
import { occupiedBy } from "../shared/occupied.ts";
import { canPlan } from "../shared/plans.ts";
import { isOver } from "../shared/roadmaps.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { type Split, type SplitRequest } from "../shared/schema/splits.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { takingSplits } from "../shared/splits.ts";
import { tasksOf } from "../services/index.ts";
import { type Agents } from "./agents.ts";
import { waitingDesigns } from "./decisions.ts";
import { type DesignEngine } from "./designs.ts";
import { findLinked, seenBy } from "./linked.ts";
import { uncheckedTools } from "./messages.ts";
import { type Directory } from "./orchestrators/index.ts";
import { readOthers } from "./others.ts";
import { Refusal } from "./refusal.ts";
import { choosesFor, rulesFor, type Team } from "./roadmaps-prepare.ts";
import { digest } from "./roadmaps-shape.ts";
import { errorIn, ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { now, type SplitPreparing } from "./splits-prepare.ts";
import { type Stores } from "./storage/index.ts";

export const noBot = (name: string) =>
  `This project has no ${name}. Create one, then try again.`;

export function createSplitStart(
  services: Services,
  stores: Stores,
  linkedAgents: Agents["linkedAgents"],
  // Only checks what the form sent.
  start: DesignEngine["start"],
  directory: Directory,
  { architectOf, botFor, projectOf, step }: SplitPreparing,
  teamOf: (split: Pick<Split, "projectId">) => Promise<Team>,
) {
  const {
    bots,
    designs,
    plans,
    projects,
    roadmaps,
    splits,
    workflows,
    written,
  } = stores;

  // The same as what the launch form and the planner check, before Ducky keeps anything.
  async function begin(
    request: Extract<SplitRequest, { type: "start" }>,
  ): Promise<Answer> {
    const { always, byHand, launch } = request;
    const { projectId, taskId } = launch;
    // The answer to the same click may have been lost.
    if (splits.list().some((s) => s.asked === launch.requestId)) return ok();
    if (
      !taskId ||
      launch.prNumber ||
      launch.existingAgentId ||
      launch.worktreeId
    )
      return refuse(400, "Only a new agent on a task can refine it first.");
    if (!profileOf(launch.profile).edits || !canPlan(launch.profile))
      return refuse(
        400,
        `“${profileOf(launch.profile).use}” cannot do the sub tasks of a split.`,
      );
    if (!firstOf(launch).account || !launch.account)
      return refuse(400, "Choose an account.");
    const catalog = await directory();
    const project = findLinked(
      ...([projects, catalog, projectId, "act", launch] as const),
    );
    if ("status" in project) return project;
    const { errors, reasons } = seenBy(project, catalog);
    if (errors.length)
      return refuse(502, uncheckedTools({ ...catalog, errors, reasons }));
    const linked = projectOf({ projectId });
    let task: Task;
    try {
      task = await services.readTaskDetail(taskId, project.repository);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      return refuse(
        502,
        `Ducky cannot check ${tasksOf(taskId).name}. Try again in a minute.`,
      );
    }
    if (task.completed) return refuse(409, "This task is completed.");
    if (task.openSubtasks || written.get(taskId)?.parent)
      return refuse(
        409,
        "This task already has sub tasks, so Ducky does not split it.",
      );
    const others = await readOthers(
      ...([services, linkedAgents(catalog), catalog, linked] as const),
      [taskId],
      taskId,
    );
    if ("unread" in others) return refuse(502, others.unread + " Try again.");
    const checked = await start(launch, catalog, {
      check: true,
      ...{ always, byHand },
    });
    if (checked.status !== 200)
      return refuse(
        checked.status,
        errorIn(checked) ?? "The start was refused.",
      );
    const team = await teamOf({ projectId });
    // Nothing waits below, so what started meanwhile counts.
    const taken = whyTaken(taskId, others);
    if (taken) return refuse(409, taken);
    const researcher = botFor("assistant", linked);
    if (!researcher) return refuse(409, noBot("Assistant"));
    if (!architectOf(linked)) return refuse(409, noBot("Architect"));
    const at = now();
    const split: Split = {
      ...{ id: randomUUID(), projectId, taskId, title: task.title },
      ...{ createdAt: at, version: 1, digest: task.digest ?? digest(task.id) },
      criteria: (task.criteria ?? []).map((text, i) => ({ n: i + 1, text })),
      ...{ asked: launch.requestId, always, byHand },
      build: {
        ...{ key: "whole", taskId, title: task.title, after: [], launch },
        ...{ state: { kind: "waiting" }, since: at },
      },
      // What the owner approves now also counts for what starts later.
      rules: rulesFor(launch, team),
      corrects: team.corrects,
      chooses: choosesFor(launch, team),
      ...{ parts: [], state: { kind: "research", at } },
    };
    splits.save({
      ...split,
      research: step("task-researcher", split, researcher),
    });
    return ok();
  }

  function whyTaken(
    taskId: string,
    others: Exclude<Awaited<ReturnType<typeof readOthers>>, { unread: string }>,
  ) {
    const occupied = occupiedBy(taskId, {
      ...{ ...others, own: new Set(), unsure: true },
      assignments: projects.allAssignments(),
      publications: projects.publications(),
      ...{ bots: bots.list(), projects: projects.list() },
      runs: workflows.runs(),
      designs: waitingDesigns({ designs, projects }),
      splits: takingSplits(splits.list()),
    });
    if (occupied) return occupied;
    if (splits.openOf(taskId)) return "This task already has a split.";
    if (plans.list().some((p) => p.request.taskId === taskId))
      return "An agent is already planned for this task.";
    if (
      roadmaps
        .list()
        .some(
          (r) =>
            ["proposed", "running"].includes(r.state.kind) &&
            r.steps.some((s) => s.taskId === taskId && !isOver(s.state)),
        )
    )
      return "The plan of this project already has this task.";
    const [pull] = taskPRs(taskId, others);
    if (pull) return `#${pull.number} is open for this task.`;
  }

  return begin;
}
