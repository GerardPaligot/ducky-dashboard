import { placeText } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Open } from "../lib/navigation.ts";
import { taskIds } from "../../shared/links.ts";
import { emptyLabel } from "../../shared/state/labels.ts";
import { subjectOf } from "../../shared/state/talks.ts";
import { agentEntry, key } from "../../shared/state/work.ts";
import { computerOf } from "../../shared/places.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorId } from "../../shared/schema/tools.ts";
import { taskName } from "../../shared/tasks.ts";
import { AgentLink } from "./AgentLink.tsx";
import { AgentBot } from "./BotTag.tsx";
import { Progress } from "./Progress.tsx";
import {
  ClickNote,
  AgentProvider,
  ClickState,
  StartingAgents,
  startsIn,
} from "./ClickNotes.tsx";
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
  if (own.some((a) => a.profile === "start-chooser"))
    return "Chooses which bots start";
  if (own.some((a) => a.profile.startsWith("compass-")))
    return "Works on the principles";
}

// Its computer, when it is not this Mac.
export function AgentPlace({ agent }: { agent: Agent }) {
  const place = placeText(useDucky().data, computerOf(agent.id));
  return place && <small className="agent-place">{place}</small>;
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
  const on = [key(agentEntry(agent))];
  return (
    <>
      <div className="session">
        <button className="row agent" onClick={() => open(agentEntry(agent))}>
          <AgentProvider {...agent} />
          <b>
            <span>{agent.title}</span>
            <AgentBot agent={agent} />
            <AgentPlace agent={agent} />
          </b>
          <AgentTasks agent={agent} data={data} />
          <ClickState on={on}>
            <Progress agent={agent} />
          </ClickState>
        </button>
        <AgentLink agent={agent} />
      </div>
      <ClickNote on={on} small />
    </>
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
  const { projectId, shown } = useDucky();
  const starts = startsIn(shown, { projectId });
  if (!list.length && !starts.length)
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
      <StartingAgents starts={starts} />
      {list.map((a) => (
        <AgentRow key={a.id} agent={a} data={data} open={open} />
      ))}
    </>
  );
}
