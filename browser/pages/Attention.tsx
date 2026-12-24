import {
  Bot,
  ChevronRight,
  CircleX,
  Clock,
  GitPullRequest,
} from "lucide-react";
import { useContext } from "react";
import { AgentLink } from "../components/AgentLink.tsx";
import { AgentTasks } from "../components/Agents.tsx";
import { Busy } from "../components/TaskState.tsx";
import { Checks, Empty, Status } from "../components/ui.tsx";
import { reviewLabel } from "../lib/labels.ts";
import { type Open } from "../lib/navigation.ts";
import { assignedTaskIds } from "../../shared/links.ts";
import {
  agentEntry,
  isApproved,
  key,
  label,
  prEntry,
  planStatus,
  pullLabel,
  stateLabel,
  taskEntry,
  taskState,
  type Entry,
  type QueueItem,
} from "../lib/work.ts";
import { activityLabels } from "../../shared/attention.ts";
import { orchestratorNames, type Snapshot } from "../../shared/schema.ts";

// What a card says under its title.
function Subtitle({ entry, data }: { entry: Entry; data: Snapshot }) {
  if (entry.kind === "Agent")
    return <AgentTasks agent={entry.value} data={data} />;
  return entry.kind === "Plan" ? (
    <span className="agent-tasks">{planStatus(entry.value, false).detail}</span>
  ) : null;
}

export function Attention({
  items,
  open,
  data,
}: {
  items: QueueItem[];
  open: Open;
  data: Snapshot;
}) {
  return items.length ? (
    items.map(({ entry, reason, tone }) => {
      const Icon =
        tone === "failed"
          ? CircleX
          : entry.kind === "Agent"
            ? Bot
            : entry.kind === "Plan"
              ? Clock
              : GitPullRequest;
      return (
        <div className="session" key={key(entry)}>
          <button className="row attention" onClick={() => open(entry)}>
            <span className={"flex items-center gap-2 " + tone}>
              <Icon />
              {reason}
            </span>
            <b>
              <span>{entry.value.title}</span>
              <Subtitle entry={entry} data={data} />
            </b>
            <code>
              {entry.kind === "Agent"
                ? entry.value.provider
                : cardLabel(entry, data)}
            </code>
            <ChevronRight />
          </button>
          {entry.kind === "Agent" && <AgentLink agent={entry.value} />}
        </div>
      );
    })
  ) : (
    <Empty>No open requests in available sources.</Empty>
  );
}

function cardLabel(entry: Entry, data: Snapshot) {
  if (entry.kind === "Plan")
    return orchestratorNames[entry.value.request.orchestrator];
  if (entry.kind !== "Agent") return label(entry, data);
  const { provider, prNumber, prRepository } = entry.value;
  return prNumber
    ? provider + " · " + pullLabel(prNumber, prRepository, data)
    : provider;
}

export function Board({
  data,
  attention,
  matches,
  open,
  showTasks,
}: {
  data: Snapshot;
  attention: QueueItem[];
  matches: (text: string) => boolean;
  open: Open;
  showTasks?: boolean;
}) {
  const busy = useContext(Busy);
  const waiting: QueueItem[] = [];
  const ready: QueueItem[] = [];
  const needsAction = new Set(attention.map((item) => key(item.entry)));
  for (const pr of data.prs) {
    const entry = prEntry(pr);
    if (needsAction.has(key(entry))) continue;
    if (isApproved(pr)) {
      ready.push({
        entry,
        tone: "passed",
        reason: pr.ci ? "Approved · CI passed" : "Approved",
      });
    } else {
      waiting.push({
        entry,
        tone: "pending",
        reason: pr.draft
          ? "Draft"
          : pr.conflicts
            ? activityLabels["pr-conflicts"]
            : pr.ci === "pending"
              ? "CI running"
              : reviewLabel[pr.review],
      });
    }
  }
  const running = data.agents
    .filter((agent) => agent.status === "running")
    .map((agent) => ({
      entry: agentEntry(agent),
      tone: agent.status,
      reason: agent.stage || agent.status,
    }));
  const lanes: [string, QueueItem[]][] = [
    ["Needs you", attention],
    ["Working", running],
    ["Waiting", waiting],
    ["Approved", ready],
  ];
  if (showTasks) {
    const assigned = new Set(
      data.agents.flatMap((agent) => assignedTaskIds(agent, data)),
    );
    for (const assignment of data.assignments ?? [])
      if (assignment.taskId && assignment.status !== "failed")
        assigned.add(assignment.taskId);
    const tasks = data.tasks.filter(
      (t) => !t.completed && !t.linkedOnly && !assigned.has(t.id),
    );
    if (tasks.length)
      lanes.push([
        "Open tasks",
        tasks.map((task) => {
          const state = taskState(task, data, busy);
          return {
            entry: taskEntry(task),
            tone: !state ? "idle" : state.kind === "ready" ? "done" : "waiting",
            reason: state ? stateLabel(state) : "Open task",
          };
        }),
      ]);
  }
  return (
    <div className="board">
      {lanes.map(([title, items]) => {
        const cards = items.filter(({ reason, entry }) =>
          matches(
            [
              entry.value.title,
              reason,
              key(entry),
              cardLabel(entry, data),
            ].join(" "),
          ),
        );
        return (
          <div key={title}>
            <h2>
              {title}
              <code>{cards.length}</code>
            </h2>
            {cards.map(({ entry, tone, reason }) => (
              <div key={key(entry)}>
                <button onClick={() => open(entry)}>
                  <Status tone={tone}>{reason}</Status>
                  <b>{entry.value.title}</b>
                  <Subtitle entry={entry} data={data} />
                  <span className="line">
                    <code>{cardLabel(entry, data)}</code>
                    {entry.kind === "PR" ? (
                      <Checks pr={entry.value} />
                    ) : (
                      <ChevronRight />
                    )}
                  </span>
                </button>
                {entry.kind === "Agent" && (
                  <footer>
                    <AgentLink agent={entry.value} />
                  </footer>
                )}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
