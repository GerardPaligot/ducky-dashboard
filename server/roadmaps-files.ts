import { assignedTaskIds, isTaskOf } from "../shared/links.ts";
import { computerOf } from "../shared/places.ts";
import { isOver } from "../shared/roadmaps.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type ShownStep } from "../shared/schema/roadmaps.ts";
import { sharedFiles } from "../shared/state/plans-between.ts";
import { type Seen } from "./others.ts";
import { onlyReads } from "./publish.ts";
import { type Services } from "./services.ts";
import { inBatches } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";

type Work = { taskId: string; title: string; files: string[] };

// The files that the running work of a project really changed, for the plan that the owner
// reads. It refuses nothing. What Ducky cannot read counts as unread, and never as no files.
export async function readRunning(
  { git }: Pick<Services, "git">,
  { roadmaps, workflows }: Pick<Stores, "roadmaps" | "workflows">,
  project: DuckyProject,
  { rows, tasks }: Pick<Seen, "rows" | "tasks">,
  assignments: Assignment[],
  // The tasks of the plan itself.
  own: string[],
): Promise<{ work: Work[]; unread: boolean }> {
  const steps = roadmaps
    .of(project.id)
    .approved.flatMap((r) => r.steps.map((step) => ({ step, plan: r })));
  const inPlay = new Set([
    ...workflows
      .runs()
      .flatMap((r) =>
        r.taskId && !r.dismissed && r.state.kind !== "ready" ? [r.taskId] : [],
      ),
    ...steps.flatMap(({ plan, step }) =>
      plan.state.kind === "running" && !isOver(step.state) ? [step.taskId] : [],
    ),
  ]);
  const titleOf = (id: string, fallback: string) =>
    tasks.find((t) => t.id === id)?.title ??
    steps.find(({ step }) => step.taskId === id)?.step.title ??
    fallback;
  const work = new Map<string, Work>();
  let unread = false;
  await inBatches(rows, async (agent) => {
    if (agent.chat || onlyReads(agent, assignments)) return;
    const works = agent.status === "running" || agent.status === "waiting";
    const taskId = assignedTaskIds(agent, { assignments }).find(
      (id) =>
        !own.includes(id) &&
        isTaskOf(project, id, { tasks }) &&
        (works || inPlay.has(id)),
    );
    if (!taskId) return;
    const { checkout, id, title } = agent;
    if (!checkout || computerOf(checkout) || computerOf(id)) {
      unread = true;
      return;
    }
    try {
      const base = await git.defaultBranch(checkout);
      if (!base) throw Error("No default branch");
      const start = await git.mergeBase(checkout, base);
      const files = await Promise.all([
        git.changedSince(checkout, start),
        git.untracked(checkout),
      ]);
      const known = work.get(taskId);
      work.set(taskId, {
        ...{ taskId, title: titleOf(taskId, title) },
        files: [...(known?.files ?? []), ...files.flat()],
      });
    } catch {
      unread = true;
    }
  });
  return {
    work: [...work.values()].sort((a, b) => a.taskId.localeCompare(b.taskId)),
    unread,
  };
}

export function changedBy(
  files: string[] | undefined,
  work: Work[],
): ShownStep["changedBy"] {
  const found = files
    ? work.filter((w) => sharedFiles(files, w.files).length)
    : [];
  return found.length
    ? found.map(({ taskId, title }) => ({ taskId, title }))
    : undefined;
}
