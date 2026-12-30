import { Box } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { type Open } from "../lib/navigation.ts";
import { taskIds } from "../../shared/links.ts";
import { emptyLabel } from "../lib/labels.ts";
import { subjectOf } from "../lib/talks.ts";
import { agentEntry } from "../lib/work.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";
import { taskName } from "../../shared/tasks.ts";
import { AgentLink } from "./AgentLink.tsx";
import { AgentBot } from "./BotTag.tsx";
import { Progress } from "./Progress.tsx";
import { Empty } from "./ui.tsx";

export function AgentTasks({ agent, data }: { agent: Agent; data: Snapshot }) {
  const ids = taskIds(agent, data);
  const { data: overview } = useDucky();
  return (
    <span className="agent-tasks">
      {ids.length
        ? ids.map((id) => (
            <span key={id}>
              {data.tasks.find((t) => t.id === id)?.title ?? taskName(id)}
            </span>
          ))
        : agent.chat
          ? `About ${agent.talk ? subjectOf(agent, overview, data).title : "the project"}`
          : (workOf(agent, data) ?? "No linked task")}
    </span>
  );
}

// What an agent does when its launch named no task.
function workOf({ id }: Agent, { assignments = [] }: Snapshot) {
  const own = assignments.filter((a) => a.agentId === id);
  if (own.some((a) => a.repair)) return "Repairs the default branch";
  if (own.some((a) => a.cleanup)) return "Does a cleanup";
  if (own.some((a) => a.lessons)) return "Writes the rules of the project";
  if (own.some((a) => a.profile === "lesson-finder"))
    return "Learns from the reviews";
  if (own.some((a) => a.profile === "cleanup-finder"))
    return "Looks for what to clean";
  if (own.some((a) => a.profile.startsWith("compass-")))
    return "Works on the principles";
}

export function AgentRow({
  agent,
  open,
  data,
}: {
  agent: Agent;
  open: Open;
  data: Snapshot;
}) {
  return (
    <div className="session">
      <button className="row agent" onClick={() => open(agentEntry(agent))}>
        <span className="provider">
          <Box
            className={
              agent.provider.toLowerCase().includes("claude") ? "clay" : "blue"
            }
          />
          <span>
            {agent.provider}
            <small className="block muted">
              {orchestratorNames[agent.orchestrator]}
            </small>
          </span>
        </span>
        <b>
          <span>{agent.title}</span>
          <AgentBot agent={agent} />
        </b>
        <AgentTasks agent={agent} data={data} />
        <Progress agent={agent} />
      </button>
      <AgentLink agent={agent} />
    </div>
  );
}

export function Agents({
  list,
  open,
  data,
}: {
  list: Agent[];
  open: Open;
  data: Snapshot;
}) {
  if (!list.length)
    return (
      <Empty>
        {data.agents.length
          ? "No agents to display."
          : emptyLabel(
              "No agents to display.",
              data,
              ...orchestratorId.options,
            )}
      </Empty>
    );
  return (
    <>
      <div className="row agent cols">
        <span>Provider</span>
        <span>Session</span>
        <span>Task</span>
        <span>Status</span>
      </div>
      {list.map((a) => (
        <AgentRow key={a.id} agent={a} data={data} open={open} />
      ))}
    </>
  );
}
