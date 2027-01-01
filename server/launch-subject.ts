import { canFixFeedback } from "../shared/launch.ts";
import { linksTask } from "../shared/links.ts";
import {
  cleanupsName,
  lessonsName,
  oldCommits,
  ownBotsName,
  repairName,
} from "../shared/names.ts";
import { type Health } from "../shared/schema/health.ts";
import { startsOnPull } from "../shared/schema/kinds.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { hasEveryPull } from "../shared/tasks.ts";
import { codeName, tasksIn } from "../services/index.ts";
import { forkRefused, refusesFork } from "../shared/testing.ts";
import { newCommit } from "./findings.ts";
import { context, unreadPull } from "./launch-context.ts";
import { error, type Launching } from "./launch-planning.ts";
import { readBroken } from "./repairs.ts";
import { explain } from "./sources/problems.ts";

// Reads what the agent works on, or says why it cannot start there.
export async function readSubject(launching: Launching) {
  const {
    services,
    projectSnapshot,
    request,
    planning,
    job,
    project,
    catalog,
  } = launching;
  const { taskId, prNumber, revision, profile, repair } = request;
  const { finishes, learns, tests, applied, findings, conflicts } = job;
  const { solving, stale } = job;
  const { blocked, branch, local, talk } = planning;

  const isOurs = (found?: PR) =>
    found?.branch === branch && found?.isCrossRepository === false;
  let data: Pick<Snapshot, "tasks" | "prs" | "errors">;
  let pr: PR | undefined;
  let broken: Health | undefined;
  let title = "";
  let taskDigest: string | undefined;
  if (solving) {
    // The pull request can stay open after its task is completed, and then no list
    // holds the task. The approved prompt needs nothing from it.
    data = { tasks: [], prs: [], errors: {} };
    try {
      pr = await services.readOpenPR(project.repository, prNumber!);
    } catch (problem) {
      return error(
        502,
        unreadPull(
          project.repository,
          explain(codeName(project.repository), problem),
        ),
      );
    }
  } else if (talk) {
    // Its work knows the task, which can be completed since.
    data = { tasks: [], prs: [], errors: {} };
    title = talk.title;
  } else if (blocked) {
    // Its workflow knows the task, which can be completed since.
    data = { tasks: [], prs: [], errors: {} };
    title = blocked.title;
  } else if (local) {
    data = { tasks: [], prs: [], errors: {} };
    title = local.title;
  } else if (repair) {
    broken = await readBroken(services, project.repository, repair);
    data = { tasks: [], prs: [], errors: {} };
    title = repairName;
  } else if (learns || applied) {
    data = { tasks: [], prs: [], errors: {} };
    title =
      request.cleanup || profile === "cleanup-finder"
        ? cleanupsName
        : profile === "start-chooser"
          ? ownBotsName
          : lessonsName;
  } else if (tests) {
    data = { tasks: [], prs: [], errors: {} };
    title = oldCommits;
  } else if (taskId) {
    const result = await context(
      services,
      project,
      taskId,
      branch ? null : (prNumber ?? null),
    );
    if ("error" in result) return error(result.status, result.error);
    data = result.data;
    title = result.detail.task.title;
    taskDigest = result.detail.task.digest;
    if (prNumber && !result.detail.prs.length && result.detail.partial)
      return error(502, unreadPull(project.repository, result.problem));
    pr = result.detail.prs.find((p) => p.number === prNumber);
    if (branch)
      try {
        pr = await services.readOpenPR(project.repository, prNumber!);
      } catch (problem) {
        return error(
          502,
          unreadPull(
            project.repository,
            explain(codeName(project.repository), problem),
          ),
        );
      }
  } else {
    if (!prNumber || !revision || (!findings && !startsOnPull(profile)))
      return error(400, "Choose a project PR to review or fix.");
    data = await projectSnapshot(project, catalog);
    let problem: string | undefined;
    const found = await services
      .readOpenPR(project.repository, prNumber)
      .catch((error: unknown) => {
        problem = explain(codeName(project.repository), error);
      });
    // An older list must not decide what a change does.
    if (problem) return error(502, unreadPull(project.repository, problem));
    if (
      !(branch && isOurs(found ?? undefined)) &&
      !data.prs.some((p) => p.number === prNumber) &&
      !(
        found &&
        (hasEveryPull(project) || data.tasks.some((t) => linksTask(found, t)))
      )
    ) {
      // The task that links it can be in the part that is missing.
      const unread = data.errors[tasksIn(project.tasks).errors];
      return planning.planned && unread
        ? error(502, unread)
        : error(404, "Pull request unavailable in this project.");
    }
    pr = found ?? undefined;
    // Without a task, nobody of the project asked for this code. A use that pushes has its
    // own refusal below.
    const { edits, pushes } = profileOf(profile);
    if (pr && edits && !pushes && pr.isCrossRepository !== false)
      return error(
        409,
        "Only a review can start on a pull request from a fork.",
      );
  }
  if (branch && !isOurs(pr))
    return error(stale, "The pull request of this task is no longer open.");
  if (findings && pr && pr.headRefOid !== revision)
    return error(409, newCommit);
  if (
    prNumber &&
    !blocked &&
    (!pr || pr.number !== prNumber || (revision && pr.headRefOid !== revision))
  )
    return error(
      stale,
      "Refresh the project and check the pull request revision.",
    );
  if (
    ((profile === "review-fixer" && !local) || findings) &&
    (!revision || !pr || !canFixFeedback(pr))
  )
    return error(
      409,
      "Feedback fixes require a current head branch in this repository.",
    );
  if (profile === "docs-updater" && (!revision || !pr || !canFixFeedback(pr)))
    return error(
      409,
      "An update of the documentation requires a current head branch in this repository.",
    );
  if (finishes && !local && (!revision || !pr || !canFixFeedback(pr)))
    return error(
      409,
      "The work can only go on in a current head branch of this repository.",
    );
  if (conflicts && (!revision || !pr || !canFixFeedback(pr) || !pr.baseRefName))
    return error(
      409,
      "A fix of conflicts requires a current head branch in this repository.",
    );
  if (pr && refusesFork(profile, pr)) return error(409, forkRefused);
  // A child that Ducky could not read would be missing from the prompt.
  const partial = data.errors[tasksIn(project.tasks).errors];
  if (
    (planning.check || planning.planned) &&
    taskId &&
    request.includeRelated !== false &&
    partial
  )
    return error(
      502,
      "Ducky cannot read every related task, so it cannot plan with their IDs. " +
        partial,
    );
  return { data, pr, broken, taskDigest, title };
}

export type Subject = Exclude<
  Awaited<ReturnType<typeof readSubject>>,
  { status: number }
>;
