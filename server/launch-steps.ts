import { isDeepStrictEqual } from "node:util";
import { checkLaunches } from "../shared/final.ts";
import { unreadCommenter } from "../shared/launch.ts";
import {
  conflictLimit,
  type ApprovedLaunch,
  type NextSteps,
} from "../shared/schema/launch.ts";
import { type ReviewPlace } from "../shared/schema/local.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { stepLacksSkill } from "../shared/skills.ts";
import { hasCode } from "../shared/tasks.ts";
import { codeName } from "../services/index.ts";
import {
  canFollow,
  stepsAfter,
  followedBy,
} from "../shared/workflows-steps.ts";
import { error, type Launching } from "./launch-planning.ts";
import {
  branchOf,
  defaultBranch,
  noDefaultBranch,
} from "./orchestrators/index.ts";
import { type Projects, type Services } from "./services.ts";
import { explain } from "./sources/problems.ts";
import { type Bots } from "./storage/bots.ts";
import { type Workflows } from "./storage/workflows.ts";
import { type Located } from "./linked.ts";

// The final check has none yet, because each start of it gets a new one.
export const stepIds = ({ local, open, review, fix, conflicts }: NextSteps) => [
  ...[local, open, ...(review ?? []), fix].flatMap(
    (step) => step?.requestId ?? [],
  ),
  ...(conflicts?.requestIds ?? []),
];

const newSteps = "The workflow changed. Check the next steps again.";

// Why the steps that follow this launch are not the ones that the owner saw.
async function checkSteps(
  services: Services,
  projects: Projects,
  bots: Bots,
  workflows: Workflows,
  project: Located,
  request: ApprovedLaunch,
  // What the pull request says about a review in Ducky.
  place: ReviewPlace,
  // The task, when only Ducky has its text.
  tasks: Task[],
): Promise<{ status: number; error: string } | undefined> {
  const { local, open, review, fix, final, conflicts, update } =
    request.workflow!;
  const refuse = (status: number, error: string) => ({ status, error });
  const base = await defaultBranch(services.git, project.root);
  if (!base) return refuse(409, noDefaultBranch(hasCode(project)));
  let comments;
  if (review?.some((r) => r.comments))
    try {
      comments = await services.readCommenter(project.repository);
    } catch (error) {
      return refuse(
        502,
        unreadCommenter(project.repository) +
          " " +
          explain(codeName(project.repository), error),
      );
    }
  const workflow = followedBy(project, workflows.list());
  const expected = stepsAfter(request, {
    ...{ workflow, tasks, bots: bots.list(), project, comments },
    partOf: tasks.find((t) => t.id === request.taskId)?.parentId,
    base: branchOf(base),
    // A repair, and the rules of the project, have their pull request first.
    local:
      local && !request.repair && !request.lessons
        ? { summary: place.summary }
        : undefined,
    ids: {
      commit: local?.requestId,
      open: open?.requestId ?? "",
      // The owner can leave some out for one task, but cannot add one.
      review: Object.fromEntries(
        (review ?? []).map((r) => [r.bot?.id, r.requestId]),
      ),
      withDesign: (review ?? []).flatMap((r) =>
        r.withDesign && r.bot ? [r.bot.id] : [],
      ),
      fix: fix?.requestId ?? "",
      conflicts: conflicts?.requestIds ?? [],
      final: final && { byYou: final.byYou },
      update: !!update,
    },
  });
  // Without the fields that are absent.
  const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
  if (
    !workflow.on ||
    !isDeepStrictEqual(plain(expected), plain(request.workflow))
  )
    return refuse(409, newSteps);
}

export async function refuseSteps(launching: Launching) {
  const { services, projects, bots, workflows, request, planning, project } =
    launching;
  const { requestId } = request;
  if (request.workflow) {
    if (!canFollow(request))
      return error(
        400,
        "Only a new agent that writes code from a task can follow the workflow.",
      );
    const lacking = stepLacksSkill(request);
    if (lacking) return error(400, lacking);
    const { conflicts } = request.workflow;
    if (conflicts && conflicts.requestIds.length !== conflictLimit)
      return error(400, "Check the launch options and instructions.");
    const ids = stepIds(request.workflow);
    const others = workflows
      .runs()
      .flatMap((run) => [...stepIds(run.next), ...checkLaunches(run)]);
    if (
      new Set([requestId, ...ids]).size <= ids.length ||
      others.some((id) => ids.includes(id)) ||
      ids.some((id) => projects.assignment(id) ?? projects.publication(id))
    )
      return error(409, "This launch ID was already used.");
    const refused =
      !planning.approvedSteps &&
      (await checkSteps(
        ...([services, projects, bots, workflows, project, request] as const),
        workflows.placeOf(project.sourceId),
        services.writtenTasks(request.taskId),
      ));
    if (refused) return error(refused.status, refused.error);
  }
}
