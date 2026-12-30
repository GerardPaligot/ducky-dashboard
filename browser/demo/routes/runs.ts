import { startedProfile } from "../../../shared/cleared.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type Action } from "../../../shared/schema/runs.ts";
import { ago } from "../data/basics.ts";
import { type Call, type Route } from "../route.ts";
import { change, read } from "../state.ts";
import { checkOutside } from "./outside.ts";
import { runs as started } from "./cleared.ts";
import { follow } from "./roadmaps.ts";
import { settle } from "../starts.ts";

function start(action: Extract<Action, { type: "start" }>) {
  const { account, orchestrator, provider, taskId } = action;
  const { bots, tasks } = read();
  const run: Agent = {
    id: "demo-" + action.requestId,
    orchestrator,
    canStop: orchestrator === "paseo",
    canOpen: orchestrator === "orca",
    title: agentName({
      ...action,
      title: tasks.find((t) => t.id === taskId)?.title,
      bot: bots?.find((b) => b.id === action.bot?.id),
    }),
    taskId,
    taskLinks: taskId ? [{ taskId, via: "agent" }] : [],
    provider,
    account,
    status: "running",
    stage: "Starting",
    updatedAt: ago(0),
  };
  if (taskId)
    started.push({
      at: run.updatedAt,
      what: startedProfile(action.profile),
      on: { taskId },
    });
  change((old) => {
    const project = old.projects?.find((p) => p.sourceId === action.sourceId);
    const record: Assignment | undefined = action.bot &&
      project && {
        requestId: action.requestId,
        projectId: project.id,
        botId: action.bot.id,
        taskId,
        profile: action.profile,
        orchestrator,
        provider,
        agentId: run.id,
        createdAt: run.updatedAt,
        status: "started",
      };
    return {
      ...old,
      agents: [run, ...old.agents],
      assignments: [...(record ? [record] : []), ...(old.assignments ?? [])],
    };
  });
}

const stop = (id: string) =>
  change((old) =>
    follow(
      settle({
        ...old,
        agents: old.agents.map((agent) =>
          agent.id === id
            ? { ...agent, status: "idle", stage: "Stopped", updatedAt: ago(0) }
            : agent,
        ),
      }),
    ),
  );

export const runs: Route[] = [
  {
    method: "POST",
    path: "/api/action",
    answer({ value }: Call<Action>) {
      if (value.type === "start") {
        checkOutside(value);
        start(value);
      } else if (value.type === "stop") stop(value.id);
    },
  },
];
