import { createHash } from "node:crypto";
import { botProblem } from "../shared/bots.ts";
import { chatJobs, onlyFromProject } from "../shared/chat.ts";
import { evaluatesIdea } from "../shared/evaluations.ts";
import { globalPrompt, lacksInstructions } from "../shared/launch.ts";
import { agentName } from "../shared/names.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { profiles } from "../shared/schema/profiles.ts";
import { type Action } from "../shared/schema/runs.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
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
import { lacksSkills, notSetUp } from "./elsewhere.ts";
import { expectName, nameAgent } from "./launch-agents.ts";
import { type Planning } from "./launch-planning.ts";
import { linkableSources, linkedProjects } from "./linked.ts";
import { notInDucky, notListed, unknownProject } from "./messages.ts";
import {
  defaultBranch,
  sourceRef,
  type Catalog,
  noDefaultBranch,
} from "./orchestrators/index.ts";
import { OpenedTerminal } from "./orchestrators/tools.ts";
import { NotStarted } from "./refusal.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { explained } from "./tools.ts";
import { checkoutAt } from "./located.ts";
import { computerOf } from "../shared/places.ts";

// The checkout where a run from outside a project starts.
export async function placeRun(
  { projects, services }: Context,
  catalog: Catalog,
  taskId?: string,
  // The project that the owner chose. The one of the task wins.
  sourceId?: string,
) {
  const { shown } = linkedProjects(projects, catalog);
  const bound = taskId ? await boundProjects(services, shown, taskId) : [];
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
  const id = bound[0]?.sourceId ?? sourceId;
  if (!id) return refuse(400, "Choose a project.");
  const chosen = linkableSources(projects, catalog).find((s) => s.id === id);
  if (!chosen) return refuse(403, notInDucky);
  const root = checkoutAt(projects, { sourceId: id })?.root;
  const current = catalog.sources.find((d) => d.project.id === root);
  if (!current)
    return notListed(
      catalog,
      "No agent tool has this project any more. Choose Add project and its folder.",
      409,
    );
  if (!bound.length && chosen.outage?.blocked)
    return refuse(502, chosen.outage.reason + " Try again.");
  return { current, bound };
}

// Starts an agent from outside a project. With `look`, it only says if the same click would
// start one.
export async function startRun(
  ducky: Context,
  catalog: Catalog,
  run: Extract<Action, { type: "start" }>,
  askedAt: string,
  { look }: Pick<Planning, "look"> = {},
): Promise<Answer> {
  const { bots, projects, services } = ducky;
  if ([...chatJobs, talkJob].includes(run.profile))
    return refuse(400, onlyFromProject);
  if (evaluatesIdea(run.profile))
    return refuse(
      400,
      "Start the evaluation of an idea from its project, which keeps the answer.",
    );
  const place = await placeRun(ducky, catalog, run.taskId, run.sourceId);
  if ("status" in place) return place;
  const { current, bound } = place;
  if (run.taskId && isWritten(run.taskId)) return refuse(409, startsInProject);
  const own = bound.length
    ? bound
    : projects.all().filter((p) => p.sourceId === current.home);
  if (own.length && !own.some((p) => usesTool(p, run.orchestrator)))
    return refuse(
      409,
      toolOff(run.orchestrator, own.find(hasAgents) ?? own[0]),
    );
  const computer = computerOf(current.project.id);
  const unready =
    notSetUp(services, run.orchestrator, computer) ??
    (await services.checks?.problem(computer, {
      ...{ code: own.every(hasCode), tool: run.orchestrator },
      folder: current.project.id,
    }));
  if (unready) return refuse(409, unready);
  if (profiles.find((p) => p.id === run.profile)?.requiresPR)
    return refuse(400, "Select a linked pull request from a project task.");
  if ((!run.taskId && !run.instructions.trim()) || lacksInstructions(run))
    return refuse(400, "Enter instructions.");
  if (run.prompt !== globalPrompt(run, computer, current.home))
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
  if (run.sourceId && run.sourceId !== current.home)
    return refuse(
      409,
      "This task now belongs to another project. Check the account, then start again.",
    );
  const changedBot =
    run.bot && run.taskId && !bound.length
      ? "This task no longer belongs to a project. Open the form again."
      : botProblem(run, current.home, bots.list());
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
    services,
    orchestrator,
    projects,
    current.home,
    { ...run, computer },
    { bot: bots.list().find(({ id }) => id === run.bot?.id)?.name },
  );
  if (typeof account !== "string") return account;
  const lacks = await lacksSkills(
    ...([services, { ...run, computer }, account] as const),
    {
      ...{ root: current.project.id, sourceId: current.home },
      tasks: own[0]?.tasks,
    },
  );
  if (lacks) return lacks;
  const problem = await validateModel(
    orchestrator,
    { ...run, computer },
    account,
  );
  if (problem) return problem;
  const name = agentName({
    ...{ taskId: run.taskId, title: await title, profile: run.profile },
    bot: bots.list().find((b) => b.id === run.bot?.id),
  });
  if (!projects.enabled().has(current.home)) return refuse(403, notInDucky);
  const base = await defaultBranch(services.git, current.project.id);
  if (!base) return refuse(409, noDefaultBranch(own.every(hasCode)));
  if (look) return ok({ account });
  if (!projects.reserveGlobal(run, digest, askedAt))
    return replay(projects.globalRun(run.requestId));
  expectName(orchestrator, projects, run.requestId, name);
  const record: Assignment | undefined = bound.length
    ? {
        requestId: run.requestId,
        projectId: bound[0].id,
        computer,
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
  const answer = await orchestrator
    .launch(
      ...([source, base, "ducky/global-" + run.requestId] as const),
      { ...run, account, name },
      undefined,
      run.taskId ? { taskIds: [run.taskId] } : { none: "a pull request alone" },
    )
    .catch((error) => {
      services.tools?.learnFrom({ ...run, computer }, error);
      if (error instanceof OpenedTerminal) return error;
      if (!(error instanceof NotStarted)) throw error;
      projects.release(run.requestId);
      throw explained(services.tools, { ...run, computer }, error);
    });
  if (answer instanceof OpenedTerminal) {
    const { workspaceId } = answer;
    if (record) projects.confirm({ ...record, workspaceId, terminal: true });
    return ok({ id: run.requestId, terminal: true });
  }
  const { account: used, ...launched } = answer;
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
