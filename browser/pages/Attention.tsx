import { usesCode } from "../lib/services.ts";
import {
  Bot,
  ChevronRight,
  CircleDashed,
  CircleX,
  ClipboardCheck,
  ListChecks,
  Clock,
  Compass,
  Sprout,
  DraftingCompass,
  GitBranch,
  GitPullRequest,
  GraduationCap,
  ListOrdered,
  Split,
  MonitorOff,
  PlugZap,
  Workflow,
} from "lucide-react";
import { useContext } from "react";
import { AgentLink } from "../components/AgentLink.tsx";
import { AgentPlace, AgentTasks } from "../components/Agents.tsx";
import { ClickNote } from "../components/ClickNotes.tsx";
import { AgentBot } from "../components/BotTag.tsx";
import { MergeButton } from "../components/Merge.tsx";
import { EndActions } from "../components/TaskEnd.tsx";
import { Busy } from "../components/TaskState.tsx";
import { RunActions } from "../components/TaskWorkflow.tsx";
import { Checks, Empty, Status } from "../components/ui.tsx";
import { clickOn } from "../lib/clicks.ts";
import { reviewLabel } from "../lib/labels.ts";
import { type SilentComputer } from "../lib/missingTools.ts";
import { describeEnd } from "../lib/task-ends.ts";
import { splitNeed } from "../lib/splits.ts";
import { type Open } from "../lib/navigation.ts";
import { assignedTaskIds } from "../../shared/links.ts";
import {
  agentEntry,
  ago,
  isApproved,
  key,
  label,
  prEntry,
  resultEntry,
  projectFor,
  roadmapNeed,
  planStatus,
  pullLabel,
  taskEntry,
  taskNote,
  type Entry,
  type QueueItem,
} from "../lib/work.ts";
import { compassNeed } from "../lib/compass.ts";
import { lessonNeed } from "../lib/lessonsWork.ts";
import { activityLabels } from "../../shared/attention.ts";
import { describeCompletion, isOver } from "../../shared/completions.ts";
import { designLabel, isOpen } from "../../shared/designs.ts";
import { toTryOf } from "../../shared/final.ts";
import { redOf } from "../../shared/health.ts";
import {
  progressLabel,
  progressOf,
  progressTone,
} from "../../shared/progress.ts";
import { type Health } from "../../shared/schema/health.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { handlesConflicts } from "../../shared/workflows-conflicts.ts";
import { finalAnswer, needsLook } from "../../shared/workflows-runs.ts";
import { runLabel } from "../../shared/workflows-words.ts";

function sinceText(health: Health) {
  const red = redOf(health);
  if (!red) return;
  const { at, number, orEarlier, title } = red.since;
  return `Since ${number ? `#${number} ` : ""}${title} · ${ago(at)}${orEarlier ? " or earlier" : ""}`;
}

const sinceAway = ({ awaySince, items }: SilentComputer) =>
  `Its last answer was ${ago(awaySince)}. Waiting for it: ${items.length}`;

// What a card says under its title.
function Subtitle({ entry, data }: { entry: Entry; data: Snapshot }) {
  if (entry.kind === "Agent")
    return (
      <>
        <AgentBot agent={entry.value} />
        <AgentPlace agent={entry.value} />
        <AgentTasks agent={entry.value} data={data} />
      </>
    );
  const detail =
    entry.kind === "Plan"
      ? planStatus(entry.value, false).detail
      : entry.kind === "Workflow"
        ? (toTryOf(entry.value) ?? runLabel(entry.value).detail)
        : entry.kind === "Design"
          ? designLabel(entry.value).detail
          : entry.kind === "Result"
            ? describeCompletion(entry.value).reason
            : entry.kind === "Branch"
              ? sinceText(entry.value)
              : entry.kind === "Computer"
                ? sinceAway(entry.value)
                : entry.kind === "Tool"
                  ? entry.value.detail
                  : entry.kind === "Lesson"
                    ? lessonNeed(entry.value)?.detail
                    : entry.kind === "Compass"
                      ? compassNeed(entry.value)?.detail
                      : entry.kind === "Garden"
                        ? entry.value.need?.detail
                        : entry.kind === "Split"
                          ? splitNeed(entry.value)?.detail
                          : entry.kind === "End"
                            ? describeEnd(entry.value).detail
                            : entry.kind === "Roadmap" &&
                              roadmapNeed(entry.value)?.detail;
  return detail ? <span className="agent-tasks">{detail}</span> : null;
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
            : entry.kind === "Task"
              ? CircleDashed
              : entry.kind === "Plan"
                ? Clock
                : entry.kind === "Workflow"
                  ? Workflow
                  : entry.kind === "Design"
                    ? DraftingCompass
                    : entry.kind === "Result"
                      ? ClipboardCheck
                      : entry.kind === "Split"
                        ? Split
                        : entry.kind === "End"
                          ? ListChecks
                          : entry.kind === "Roadmap"
                            ? ListOrdered
                            : entry.kind === "Lesson"
                              ? GraduationCap
                              : entry.kind === "Compass"
                                ? Compass
                                : entry.kind === "Tool"
                                  ? PlugZap
                                  : entry.kind === "Computer"
                                    ? MonitorOff
                                    : entry.kind === "Garden"
                                      ? Sprout
                                      : entry.kind === "Branch"
                                        ? GitBranch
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
          {entry.kind === "PR" && <MergeButton pr={entry.value} />}
          {entry.kind === "Workflow" && <RunActions run={entry.value} />}
          {entry.kind === "End" && <EndActions end={entry.value} />}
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
  if (
    entry.kind === "Workflow" ||
    entry.kind === "Design" ||
    entry.kind === "Result" ||
    entry.kind === "Roadmap" ||
    entry.kind === "Split" ||
    entry.kind === "End" ||
    entry.kind === "Lesson" ||
    entry.kind === "Compass" ||
    entry.kind === "Garden"
  )
    return projectFor(entry, data)?.name ?? entry.kind;
  if (entry.kind === "Branch") return entry.value.repository;
  if (entry.kind === "Tool")
    return orchestratorNames[entry.value.tool.orchestrator];
  if (entry.kind === "Computer") return "Computer";
  if (entry.kind !== "Agent") return label(entry, data);
  const { provider, prNumber, prRepository } = entry.value;
  return prNumber
    ? provider + " · " + pullLabel(prNumber, prRepository, data)
    : provider;
}

export function Board({
  data,
  attention,
  clicked,
  matches,
  open,
}: {
  data: Snapshot;
  attention: QueueItem[];
  // What the owner already acted on.
  clicked: QueueItem[];
  matches: (text: string) => boolean;
  open: Open;
}) {
  const busy = useContext(Busy);
  const waiting: QueueItem[] = [];
  const ready: QueueItem[] = [];
  const needsAction = new Set(
    [...attention, ...clicked].map((item) => key(item.entry)),
  );
  // The card of a final check already offers to merge its pull request.
  const checked = new Set(
    attention.map(({ entry }) =>
      entry.kind === "Workflow" && finalAnswer(entry.value)
        ? entry.value.pull?.url.toLowerCase()
        : undefined,
    ),
  );
  for (const pr of data.prs) {
    const entry = prEntry(pr);
    if (needsAction.has(key(entry)) || checked.has(pr.url.toLowerCase()))
      continue;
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
            ? handlesConflicts(pr, data)
              ? "Fixing conflicts"
              : activityLabels["pr-conflicts"]
            : pr.ci === "pending"
              ? "CI running"
              : reviewLabel[pr.review],
      });
    }
  }
  const running: QueueItem[] = [
    ...clicked,
    ...data.agents
      .filter((agent) => progressOf(agent).kind === "working")
      .map((agent) => ({
        entry: agentEntry(agent),
        tone: progressTone(agent),
        reason: progressLabel(agent),
      }))
      .filter(({ entry }) => !clicked.some((c) => key(c.entry) === key(entry))),
  ];
  // Its agent is there while it works again.
  for (const result of data.completions ?? []) {
    const { label, needsYou, tone } = describeCompletion(result);
    if (needsYou || isOver(result) || label === "Working") continue;
    (label === "Kept open" ? waiting : running).push({
      ...{ entry: resultEntry(result), tone, reason: label },
    });
  }
  const lanes: [string, QueueItem[]][] = [
    ["Needs you", attention],
    ["Working", running],
    ["Waiting", waiting],
  ];
  if (usesCode(data)) lanes.push(["Approved", ready]);
  const assigned = new Set(
    data.agents.flatMap((agent) => assignedTaskIds(agent, data)),
  );
  for (const assignment of data.assignments ?? [])
    if (assignment.taskId && assignment.status !== "failed")
      assigned.add(assignment.taskId);
  for (const design of (data.designs ?? []).filter(isOpen))
    assigned.add(design.taskId);
  const tasks = data.tasks.flatMap((task): QueueItem[] => {
    const entry = taskEntry(task);
    const note = taskNote(task, data, busy);
    if (
      task.completed ||
      task.linkedOnly ||
      needsAction.has(key(entry)) ||
      // Conflicts matter even when an agent has the task.
      (assigned.has(task.id) && !note?.stuck)
    )
      return [];
    const { tone, text } = note ?? { tone: "idle", text: "Open task" };
    return [{ entry, tone, reason: text }];
  });
  if (tasks.length) lanes.push(["Open tasks", tasks]);
  const withClick = (item: QueueItem): QueueItem => {
    const click = clickOn([key(item.entry)], data);
    return click ? { ...item, tone: click.tone, reason: click.label } : item;
  };
  return (
    <div className="board">
      {lanes.map(([title, items]) => {
        const cards = items
          .map(withClick)
          .filter(({ reason, entry }) =>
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
                <ClickNote on={[key(entry)]} small />
                {entry.kind === "Agent" && (
                  <footer>
                    <AgentLink agent={entry.value} />
                  </footer>
                )}
                {entry.kind === "PR" && (
                  <footer>
                    <MergeButton pr={entry.value} />
                  </footer>
                )}
                {entry.kind === "End" && (
                  <footer>
                    <EndActions end={entry.value} />
                  </footer>
                )}
                {entry.kind === "Workflow" && needsLook(entry.value) && (
                  <footer>
                    <RunActions run={entry.value} />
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
