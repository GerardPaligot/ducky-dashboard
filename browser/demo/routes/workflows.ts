import { limitsOf, reviewersName } from "../../../shared/limits.ts";
import { type ApprovedLaunch } from "../../../shared/schema/launch.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import {
  author,
  type ProjectStart,
  type ShownRun,
  type WorkflowRequest,
} from "../../../shared/schema/workflows.ts";
import {
  canResume,
  canStop,
  misfit,
  removeFirst,
  showRun,
  triggers,
  workersAt,
} from "../../../shared/workflows.ts";
import { withWorkflow } from "../../lib/work.ts";
import { ago, repository } from "../data/basics.ts";
import { shortcuts } from "../data/tasks.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { projectOf } from "./projects.ts";

// Adds the workflow of a launch. It takes the place of the earlier ones of its task.
export function followLaunch(data: Snapshot, launch: ApprovedLaunch): Snapshot {
  const { requestId, projectId, taskId, bot, workflow: next } = launch;
  if (!next || !taskId) return data;
  const { saved = [], runs = [] } = data.workflows ?? {};
  const replaced = runs
    .filter((r) => r.taskId === taskId)
    .reduce((all, { id }) => withWorkflow(all, { type: "stop", id }), {
      saved,
      runs,
    });
  const run: ShownRun = showRun({
    id: requestId,
    projectId,
    taskId,
    title:
      [...data.tasks, ...shortcuts].find((t) => t.id === taskId)?.title ?? "",
    botId: bot?.id,
    createdAt: ago(0),
    next,
    state: { kind: "waiting", step: "code" },
  });
  return { ...data, workflows: { saved, runs: [run, ...replaced.runs] } };
}

// What the server refuses.
function check(request: WorkflowRequest) {
  const { bots = [], limits, workflows } = read();
  if (request.type !== "save") {
    const run = workflows?.runs.find((r) => r.id === request.id);
    if (!run) throw new Refusal(404, "This workflow is no longer available.");
    if (request.type === "resume") {
      if (run.state.kind === "stopped" && !canResume(run))
        throw new Refusal(409, "This workflow ended, so it cannot continue.");
      return;
    }
    if (request.type === "stop" ? !canStop(run) : run.state.kind === "waiting")
      throw new Refusal(409, "This workflow changed. Check it again.");
    return;
  }
  const { workflow } = request;
  const { reviewers } = limitsOf(limits, workflow.sourceId);
  const chosen = workersAt("review", workflow).length;
  if (chosen > reviewers)
    throw new Refusal(
      409,
      `“${reviewersName}” is ${reviewers}. ${removeFirst(chosen, reviewers)}`,
    );
  for (const { id } of triggers)
    for (const worker of workersAt(id, workflow)) {
      if (worker === author) continue;
      const bot = bots.find(
        (b) =>
          b.id === worker && !b.deleted && b.sourceId === workflow.sourceId,
      );
      const reason = bot
        ? misfit(id, bot)
        : "This bot is no longer in this project. Choose another one.";
      if (reason) throw new Refusal(409, reason);
    }
}

export const workflows: Route[] = [
  {
    method: "GET",
    path: "/api/projects/:id/start",
    answer: ({ params }): ProjectStart => ({
      base: projectOf(params.id).repository === repository ? "develop" : "main",
    }),
  },
  {
    method: "POST",
    path: "/api/workflows",
    answer({ value }: Call<WorkflowRequest>) {
      check(value);
      change((old) => ({
        ...old,
        workflows: withWorkflow(old.workflows, value),
      }));
    },
  },
];
