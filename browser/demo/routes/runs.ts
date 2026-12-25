import { startedProfile } from "../../../shared/cleared.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Action } from "../../../shared/schema/runs.ts";
import { taskName } from "../../../shared/tasks.ts";
import { ago } from "../data/basics.ts";
import { type Call, type Route } from "../route.ts";
import { change } from "../state.ts";
import { runs as started } from "./cleared.ts";
import { settle } from "./plans.ts";

function start(action: Extract<Action, { type: "start" }>) {
  const { account, instructions, orchestrator, provider, taskId } = action;
  const run: Agent = {
    id: "demo-" + action.requestId,
    orchestrator,
    canStop: orchestrator === "paseo",
    canOpen: orchestrator === "orca",
    title: instructions.trim() || (taskId ? taskName(taskId) : ""),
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
  change((old) => ({ ...old, agents: [run, ...old.agents] }));
}

const stop = (id: string) =>
  change((old) =>
    settle({
      ...old,
      agents: old.agents.map((agent) =>
        agent.id === id
          ? { ...agent, status: "idle", stage: "Stopped", updatedAt: ago(0) }
          : agent,
      ),
    }),
  );

export const runs: Route[] = [
  {
    method: "POST",
    path: "/api/action",
    answer({ value }: Call<Action>) {
      if (value.type === "start") start(value);
      else if (value.type === "stop") stop(value.id);
    },
  },
];
