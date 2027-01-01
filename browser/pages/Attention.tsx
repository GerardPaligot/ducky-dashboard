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
  ShieldX,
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
import { StartAnswer } from "../components/OwnBot.tsx";
import { SeenButton } from "../components/Refusals.tsx";
import { Checks, Empty, Status } from "../components/ui.tsx";
import { clickOn } from "../../shared/state/clicked.ts";
import { detailOf } from "../../shared/state/details.ts";
import { lanesOf } from "../../shared/state/lanes.ts";
import { type Open } from "../lib/navigation.ts";
import {
  key,
  label,
  projectFor,
  pullLabel,
  type Entry,
  type QueueItem,
} from "../../shared/state/work.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { needsLook } from "../../shared/workflows-runs.ts";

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
  const detail = detailOf(entry);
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
                            : entry.kind === "Lesson" ||
                                entry.kind === "TeamLesson"
                              ? GraduationCap
                              : entry.kind === "Compass"
                                ? Compass
                                : entry.kind === "Tool"
                                  ? PlugZap
                                  : entry.kind === "Computer"
                                    ? MonitorOff
                                    : entry.kind === "Garden"
                                      ? Sprout
                                      : entry.kind === "Own"
                                        ? Bot
                                        : entry.kind === "Refused"
                                          ? ShieldX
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
          {entry.kind === "Own" && <StartAnswer {...entry.value} />}
          {entry.kind === "Refused" && <SeenButton {...entry.value} />}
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
    entry.kind === "Garden" ||
    entry.kind === "Own" ||
    entry.kind === "Refused"
  )
    return projectFor(entry, data)?.name ?? entry.kind;
  if (entry.kind === "Branch") return entry.value.repository;
  if (entry.kind === "Tool")
    return orchestratorNames[entry.value.tool.orchestrator];
  if (entry.kind === "Computer") return "Computer";
  if (entry.kind === "TeamLesson") return "Lesson";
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
  const { running, waiting, ready, tasks } = lanesOf({
    ...{ data, attention, clicked, busy },
  });
  const lanes: [string, QueueItem[]][] = [
    ["Needs you", attention],
    ["Working", running],
    ["Waiting", waiting],
  ];
  if (usesCode(data)) lanes.push(["Approved", ready]);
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
                {entry.kind === "Own" && (
                  <footer>
                    <StartAnswer {...entry.value} />
                  </footer>
                )}
                {entry.kind === "Refused" && (
                  <footer>
                    <SeenButton {...entry.value} />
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
