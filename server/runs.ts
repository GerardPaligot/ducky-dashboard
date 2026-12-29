import { createHash } from "node:crypto";
import { botProblem } from "../shared/bots.ts";
import { chatJobs, onlyFromProject } from "../shared/chat.ts";
import { globalPrompt, lacksInstructions } from "../shared/launch.ts";
import { agentName } from "../shared/names.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { profiles } from "../shared/schema/profiles.ts";
import { type Action } from "../shared/schema/runs.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { toolOff, usesTool, hasAgents } from "../shared/services.ts";
import { talkJob } from "../shared/talks.ts";
import {
  taskRepository,
  hasCode,
  isWritten,
  startsInProject,
} from "../shared/tasks.ts";
import { tasksOf } from "../services/index.ts";
import { boundProjects } from "./bindings.ts";
import { type Context } from "./context.ts";
import { chooseAccount, validateModel } from "./launch-accounts.ts";
import { expectName, nameAgent } from "./launch-agents.ts";
import { linkableSources, linkedProjects } from "./linked.ts";
import { notInDucky, notListed, unknownProject } from "./messages.ts";
import {
  NotStarted,
  defaultBranch,
  sourceRef,
  type Catalog,
  noDefaultBranch,
} from "./orchestrators/index.ts";
import { ok, refuse, type Answer } from "./route.ts";

const projectGone = "This project is not in Ducky any more. Refresh the page.";

// The checkout where a run from outside a project starts.
export async function placeRun(
  { projects, services }: Context,
  catalog: Catalog,
  orchestrator: OrchestratorId,
  taskId?: string,
  projectId?: string,
) {
  const { shown } = linkedProjects(projects, catalog);
  const chosen = shown.filter((p) => p.id === projectId);
  if (projectId && !chosen.length) return refuse(404, projectGone);
  const bound =
    taskId && !projectId
      ? await boundProjects(services, shown, taskId)
      : chosen;
  if (!bound)
    return refuse(
      502,
      "Could not check which project this task belongs to. Retry, or start it from its project.",
    );
  if (taskId && taskRepository(taskId) && !bound.length)
    return refuse(409, "Link this repository as a project first.");
  if (new Set(bound.map((p) => p.sourceId)).size > 1)
    return refuse(
      409,
      "This task belongs to several bound projects. Start it from a project.",
    );
  const silent = bound.find((p) => p.outage?.blocked)?.outage;
  if (silent) return refuse(502, silent.reason + " Try again.");
  const checkouts = catalog.sources.filter((d) =>
    bound.length ? d.project.id === bound[0].sourceId : d.project.canStart,
  );
  const current =
    checkouts.find((d) => d.handles[orchestrator]) ?? checkouts[0];
  if (current) return { current, bound };
  return catalog.unfollowed || catalog.sources.some((s) => s.unread)
    ? refuse(
        502,
        "Git could not check which project is the current repository. Try again.",
      )
    : linkableSources(projects, catalog).some((s) => s.canStart)
      ? notListed(
          catalog,
          "No agent tool has the current repository any more. Choose Add project and its folder.",
          409,
        )
      : refuse(403, "Add the project of DUCKY_REPOSITORY to Ducky first.");
}

// Starts an agent from outside a project.
export async function startRun(
  ducky: Context,
  catalog: Catalog,
  run: Extract<Action, { type: "start" }>,
  askedAt: string,
): Promise<Answer> {
  const { bots, projects, services } = ducky;
  if ([...chatJobs, talkJob].includes(run.profile))
    return refuse(400, onlyFromProject);
  if (run.taskId && run.projectId)
    return refuse(400, "Start the task from its project.");
  const place = await placeRun(
    ...([ducky, catalog, run.orchestrator] as const),
    ...([run.taskId, run.projectId] as const),
  );
  if ("status" in place) return place;
  const { current, bound } = place;
  if (run.taskId && isWritten(run.taskId)) return refuse(409, startsInProject);
  if (bound.length && !bound.some((p) => usesTool(p, run.orchestrator)))
    return refuse(
      409,
      toolOff(run.orchestrator, bound.find(hasAgents) ?? bound[0]),
    );
  if (profiles.find((p) => p.id === run.profile)?.requiresPR)
    return refuse(400, "Select a linked pull request from a project task.");
  if ((!run.taskId && !run.instructions.trim()) || lacksInstructions(run))
    return refuse(400, "Enter instructions.");
  if (run.prompt !== globalPrompt(run))
    return refuse(409, "Review the updated prompt.");
  const digest = createHash("sha256").update(JSON.stringify(run)).digest("hex");
  const replay = (previous: ReturnType<typeof projects.globalRun>) => {
    if (previous?.digest !== digest)
      return refuse(409, "This launch ID was already used.");
    if (!previous.agentId)
      return refuse(
        409,
        `Launch unconfirmed. Check ${orchestratorNames[run.orchestrator]} before starting another run.`,
      );
    return ok({ id: previous.agentId });
  };
  const previous = projects.globalRun(run.requestId);
  if (previous) return replay(previous);
  const orchestrator = services.orchestrators.find(
    (o) => o.id === run.orchestrator,
  );
  const source = sourceRef(current, run.orchestrator);
  if (!orchestrator || !source)
    return refuse(409, unknownProject(run.orchestrator, catalog));
  if (run.sourceId && run.sourceId !== current.project.id)
    return refuse(
      409,
      "This task now belongs to another project. Check the account, then start again.",
    );
  const changedBot =
    run.bot && !bound.length
      ? "This task no longer belongs to a project. Open the form again."
      : botProblem(run, current.project.id, bots.list());
  if (changedBot) return refuse(409, changedBot);
  // Beside the checks below, because only the name of the agent needs it.
  const title =
    run.taskId && !tasksOf(run.taskId).words.short
      ? services.readTaskDetail(run.taskId).then(
          (task) => task.title,
          () => undefined,
        )
      : undefined;
  const account = await chooseAccount(
    orchestrator,
    projects,
    current.project.id,
    run,
  );
  if (typeof account !== "string") return account;
  const problem = await validateModel(orchestrator, run, account);
  if (problem) return problem;
  const name = agentName({
    ...{ taskId: run.taskId, title: await title, profile: run.profile },
    bot: bots.list().find((b) => b.id === run.bot?.id),
  });
  if (!projects.enabled().has(current.project.id))
    return refuse(403, notInDucky);
  const base = bound.length
    ? await defaultBranch(services.git, current.project.id)
    : "origin/develop";
  if (!base) return refuse(409, noDefaultBranch(bound.every(hasCode)));
  if (!projects.reserveGlobal(run, digest, askedAt))
    return replay(projects.globalRun(run.requestId));
  expectName(orchestrator, projects, run.requestId, name);
  const record: Assignment | undefined = bound.length
    ? {
        requestId: run.requestId,
        projectId: bound[0].id,
        taskId: run.taskId,
        botId: run.bot?.id,
        profile: run.profile,
        orchestrator: run.orchestrator,
        provider: run.provider,
        model: run.model,
        reasoning: run.reasoning,
        createdAt: new Date().toISOString(),
        askedAt,
        status: "uncertain",
      }
    : undefined;
  if (record) projects.reserve(record, digest);
  const { account: used, ...launched } = await orchestrator
    .launch(source, base, "ducky/global-" + run.requestId, {
      ...run,
      account,
      name,
    })
    .catch((error) => {
      if (error instanceof NotStarted) projects.release(run.requestId);
      throw error;
    });
  const { agentId } = launched;
  projects.confirmGlobal(run.requestId, agentId);
  if (record) projects.confirm({ ...record, ...launched, status: "started" });
  projects.rememberAccount(agentId, used);
  await nameAgent(orchestrator, projects, {
    ...{ requestId: run.requestId, agentId, name },
  });
  return ok({
    id: agentId,
    accountChanged: used !== account || undefined,
  });
}
