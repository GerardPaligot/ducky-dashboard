import { finishHere } from "./written.ts";
import { linksTask } from "../../../shared/links.ts";
import { agentOn } from "../../../shared/places.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import {
  type ApprovedLaunch,
  type LaunchModel,
} from "../../../shared/schema/launch.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { type Provider } from "../../../shared/schema/tools.ts";
import { ago } from "../data/basics.ts";
import { shortcuts } from "../data/tasks.ts";
import { answerThreads, toSend } from "../findings.ts";
import { type Call, type Route } from "../route.ts";
import { followLaunch } from "../runs.ts";
import { change, read } from "../state.ts";
import { evaluatesIdea } from "../../../shared/evaluations.ts";
import { finishIdea, replaced } from "./completions.ts";
import { applyCompass, checkCompass, isCompass } from "./compass.ts";
import { finishPush } from "./conflicts.ts";
import { applyClean, checkClean } from "./garden.ts";
import { checkRepair, finishRepair } from "./health.ts";
import { apply, checkApply } from "./lessons.ts";
import { checkOutside } from "./outside.ts";
import { pullOf } from "./pulls.ts";

// Another tool gives no list.
const models: Partial<Record<Provider, LaunchModel[]>> = {
  codex: [
    {
      id: "demo-codex",
      model: "Codex demo",
      thinkingOptionIds: ["low", "high"],
    },
    { id: "demo-fast", model: "Fast demo", thinkingOptionIds: [] },
  ],
  claude: [
    {
      id: "demo-claude",
      model: "Claude demo",
      thinkingOptionIds: ["medium", "high"],
    },
  ],
};

// Adds the agent of a launch, or sends the work to one that exists.
export function startAgent(data: Snapshot, launch: ApprovedLaunch): Snapshot {
  const {
    requestId,
    taskId,
    projectId,
    profile,
    provider,
    prNumber,
    repair,
    lessons,
    cleanup,
    revision,
  } = launch;
  const previous = data.agents.find(
    (agent) => agent.id === launch.existingAgentId,
  );
  const host =
    previous ??
    data.agents.find(
      (a) => launch.worktreeId && a.workspace?.id === launch.worktreeId,
    );
  const agentId = previous?.id ?? agentOn(launch.computer, "demo-" + requestId);
  const createdAt = ago(0);
  const pr = data.prs.find((p) => p.number === prNumber);
  // A pull request can link the task that the launch does not name.
  const task = [...data.tasks, ...shortcuts].find((t) =>
    taskId ? t.id === taskId : pr && linksTask(pr, t),
  );
  const run: Agent = {
    ...previous,
    id: agentId,
    orchestrator: launch.orchestrator,
    canStop: launch.orchestrator === "paseo",
    canOpen: launch.orchestrator === "orca",
    launchId: requestId,
    title:
      previous?.title ??
      agentName({
        ...{ profile, prNumber, repair, lessons, cleanup },
        taskId: task?.id ?? taskId,
        title: task?.title,
        bot: data.bots?.find((b) => b.id === launch.bot?.id),
      }),
    provider,
    account: launch.account ?? previous?.account,
    unread: false,
    stage: "Starting",
    updatedAt: createdAt,
    status: "running",
    taskId: taskId ?? previous?.taskId,
    prNumber: prNumber ?? previous?.prNumber,
    branch: host?.branch,
    workspace: host?.workspace ?? {
      id: agentId,
      name: data.projects!.find((p) => p.id === projectId)!.workspaceName,
    },
  };
  return {
    ...followLaunch(data, launch),
    completions: replaced(data, launch),
    agents: [run, ...data.agents.filter((agent) => agent.id !== agentId)],
    assignments: [
      {
        requestId,
        taskId,
        projectId,
        botId: launch.bot?.id,
        profile,
        orchestrator: launch.orchestrator,
        provider,
        model: launch.model,
        reasoning: launch.reasoning,
        prNumber,
        repair,
        lessons,
        cleanup,
        revision,
        worktreeId: launch.worktreeId,
        agentId,
        existingAgentId: launch.existingAgentId,
        workspaceId: run.workspace?.id,
        computer: launch.computer,
        createdAt,
        status: "started",
        findings:
          profile === "findings-fixer"
            ? toSend(pullOf(projectId, String(prNumber)))
            : undefined,
      },
      ...(data.assignments ?? []),
    ],
  };
}

export const launch: Route[] = [
  {
    method: "GET",
    path: "/api/models",
    answer: ({ query }) => models[query.get("provider")!] ?? [],
  },
  {
    method: "POST",
    path: "/api/launch",
    answer({ value }: Call<ApprovedLaunch>) {
      checkOutside(value);
      if (value.repair) checkRepair(value);
      // The accepted lines of the principles start as the rules of the reviews do.
      const ofCompass = !!value.lessons && isCompass(value.lessons);
      if (value.cleanup) checkClean(value);
      else if (ofCompass) checkCompass(value);
      else if (value.lessons) checkApply(value);
      change((old) => startAgent(old, value));
      if (value.repair) setTimeout(finishRepair, 4000, value);
      if (value.cleanup) applyClean(value);
      else if (ofCompass) applyCompass(value);
      else if (value.lessons) apply(value);
      if (evaluatesIdea(value.profile)) setTimeout(finishIdea, 4000, value);
      setTimeout(finishHere, 4000, value.requestId);
      if (value.profile === "conflict-fixer")
        setTimeout(finishPush, 4000, value, { conflicts: false });
      if (value.profile === "findings-fixer") {
        // Read now, because the owner can merge it meanwhile.
        const { url } = pullOf(value.projectId, String(value.prNumber));
        setTimeout(() => finishPush(value, answerThreads(url)), 4000);
      }
      return { assignment: read().assignments![0] };
    },
  },
];
