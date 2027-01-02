import { computerOf, idOf, pathOf } from "../../shared/places.ts";
import { isWritten, taskLabel } from "../../shared/tasks.ts";
import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronRight,
  Folders,
  ListChecks,
  Square,
  Zap,
} from "lucide-react";
import { client } from "../lib/client.ts";
import {
  agentProblem,
  formProblem,
  nameOf,
  whereName,
} from "../../shared/state/computers.ts";
import { demoMode, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { CostState } from "../components/TaskCosts.tsx";
import { AgentAccount } from "../components/Accounts.tsx";
import { AgentActions, ReviewButtons } from "../components/AgentActions.tsx";
import { AgentBot, useBotOf } from "../components/BotTag.tsx";
import { Answer } from "../components/Answer.tsx";
import { ChatName } from "../components/ChatName.tsx";
import { ClickNote, ClickState } from "../components/ClickNotes.tsx";
import { Cleared } from "../components/Cleared.tsx";
import { Changes } from "../components/Changes.tsx";
import { PlanDetails } from "../components/Plans.tsx";
import { Conflicts } from "../components/Conflicts.tsx";
import { Findings } from "../components/Findings.tsx";
import { AgentLink } from "../components/AgentLink.tsx";
import { PullCause } from "../components/CausedBy.tsx";
import {
  MarkFinished,
  Progress,
  ProgressNote,
} from "../components/Progress.tsx";
import { MergeState } from "../components/Merge.tsx";
import { Overlaps } from "../components/Overlaps.tsx";
import { Publish } from "../components/Publish.tsx";
import { Screenshots } from "../components/Screenshots.tsx";
import { SplitCard } from "../components/SplitCard.tsx";
import { StartsAfter } from "../components/TaskPlans.tsx";
import { TaskEndCard } from "../components/TaskEnd.tsx";
import { TaskHead, TaskScreen } from "../components/TaskScreen.tsx";
import { Checks, Reason, Status } from "../components/ui.tsx";
import { conversationsOf } from "../lib/chats.ts";
import { reviewLabel, unresolvedLabel } from "../../shared/state/labels.ts";
import { taskHash } from "../lib/navigation.ts";
import { type Popup } from "../lib/popup.ts";
import { placesProblem } from "../lib/run-places.ts";
import { type Linked } from "../lib/screen.ts";
import { subjectOf } from "../../shared/state/stage-subject.ts";
import { above, below } from "../../shared/stacks.ts";
import {
  key,
  label,
  linked,
  prEntry,
  projectFor,
  type Entry,
} from "../../shared/state/work.ts";
import { subjectOf as talkSubject } from "../../shared/state/talks.ts";
import {
  activityLabels,
  prReasons,
  quietDays,
  readyLabel,
} from "../../shared/attention.ts";
import { codeOf, tasksOf } from "../../services/index.ts";
import { remoteName } from "../../shared/branches.ts";
import { codeNameAt, linksTask } from "../../shared/links.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { handlesConflicts } from "../../shared/workflows-conflicts.ts";

function PullDetails({ pr, data }: { pr: PR; data: Snapshot }) {
  const { data: overview, open, pulls: prs, refresh, report } = useDucky();
  const hiding = useMutation({
    mutationFn: async () => {
      const { url, updatedAt } = pr;
      await send("hide-quiet", { url, updatedAt });
      report("“No activity” is hidden until this pull request changes");
      await Promise.all([
        refresh(),
        client.invalidateQueries({ queryKey: ["task"] }),
      ]);
    },
  });
  const parent = below(pr, prs);
  const neighbours = [
    ...(parent ? [["Builds on", parent] as const] : []),
    ...above(pr, prs).map((p) => ["Next in the stack", p] as const),
  ];
  const reasons = prReasons(pr, parent, handlesConflicts(pr, overview));
  // Its branch is where its agents work.
  const computer = overview.agents.flatMap((a) =>
    a.branch === pr.branch && a.prNumber === pr.number
      ? (computerOf(a.id) ?? [])
      : [],
  )[0];
  const quiet = quietDays(pr) === undefined ? undefined : reasons.at(-1);
  return (
    <>
      <code>
        {remoteName(pr)}
        {pr.baseRefName && " → " + pr.baseRefName}
        {pr.remote && `\nOn ${whereName(overview, computer)}: ${pr.branch}`}
      </code>
      {reasons.map((reason) => (
        <div className="line" key={reason}>
          <Status
            tone={
              reason === activityLabels["pr-failed"]
                ? "failed"
                : reason === readyLabel
                  ? "passed"
                  : "waiting"
            }
          >
            {reason}
          </Status>
          {reason === quiet && (
            <button
              className="secondary"
              aria-label={"Hide " + reason}
              disabled={hiding.isPending}
              onClick={() => hiding.mutate()}
            >
              Hide
            </button>
          )}
        </div>
      ))}
      {hiding.isError && (
        <p role="alert" className="failed">
          {hiding.error.message}
        </p>
      )}
      <div className="line">
        <Checks pr={pr} />
        <ClickState on={[key(prEntry(pr))]}>
          {pr.draft ? "Draft · " : ""}
          {reviewLabel[pr.review]}
        </ClickState>
      </div>
      {unresolvedLabel(pr) && <p>{unresolvedLabel(pr)}</p>}
      <MergeState pr={pr} source={prEntry(pr)} />
      <Screenshots urls={[pr.url]} />
      {neighbours.map(([relation, p]) => (
        <button
          className="row neighbour"
          key={p.url}
          onClick={() => open(prEntry(p))}
        >
          <code>{relation}</code>
          <b>
            {label(prEntry(p), data)} {p.title}
          </b>
          <ChevronRight />
        </button>
      ))}
    </>
  );
}

// A task, on the page of its project or of another one.
export function TaskDetails({
  entry,
  source,
  data: view,
  project: onPage,
  linked,
}: {
  entry: TaskEntry;
  // The panel to return to. A task with an address needs none.
  source?: Entry;
  data: Snapshot;
  // The project on screen, when it has this task.
  project?: DuckyProject;
  linked?: Linked;
}) {
  const { busy, data: overview, go, pulls } = useDucky();
  // A workflow, a design and a result are of one project, also on the page of another one.
  const own = entry.kind === "Task" ? undefined : projectFor(entry, overview);
  const here =
    entry.kind === "Task" || onPage?.id === own?.id ? onPage : undefined;
  const project = own ?? here ?? projectFor(entry, view);
  const { value } = entry;
  const taskId = entry.kind === "Task" ? value.id : entry.value.taskId;
  const from = { busy, overview, project, pulls, view };
  const home =
    project?.name ??
    (entry.kind === "Task" &&
      entry.value.projects?.map((p) => p.name).join(", "));
  return (
    <>
      {entry.kind === "Task" ? (
        <TaskHead
          label={
            (home ? home + " · " : "") +
            (isWritten(value.id)
              ? "Work"
              : "Task " +
                (tasksOf(value.id).commands ? taskLabel(value.id) : value.id))
          }
          task={entry.value}
        />
      ) : (
        <>
          <p className="label">{entry.kind}</p>
          <Dialog.Title>{value.title}</Dialog.Title>
        </>
      )}
      {entry.kind !== "Task" &&
        (project ? (
          <button
            className="secondary"
            onClick={() => {
              if (taskId) location.hash = taskHash(project.id, taskId);
              else go("Projects", project.id);
            }}
          >
            {taskId ? <ListChecks /> : <Folders />}
            Open {taskId && "its task in "}
            {project.name}
          </button>
        ) : (
          <p className="muted">Its project is unavailable.</p>
        ))}
      <TaskScreen
        key={key(entry)}
        subject={subjectOf(
          entry.kind === "Task"
            ? { task: entry.value }
            : entry.kind === "Workflow"
              ? { run: entry.value }
              : entry.kind === "Result"
                ? { completion: entry.value }
                : { design: entry.value },
          from,
        )}
        project={here}
        source={source}
        linked={linked}
      />
    </>
  );
}

type TaskEntry = Extract<
  Entry,
  { kind: "Task" | "Workflow" | "Design" | "Result" }
>;

const isTask = (entry: Entry): entry is TaskEntry =>
  ["Task", "Workflow", "Design", "Result"].includes(entry.kind);

type Props = { entry: Entry; linked?: Linked };

function Inspect({ entry: asked, linked }: Props) {
  const { locate, project, reading, historyFailed } = useDucky();
  const { data, elsewhere, entry } = locate(asked);
  // The overview has only the short form of it.
  if (reading && entry?.kind === "Workflow" && entry.value.dismissed)
    return <Dialog.Title>Loading workflow…</Dialog.Title>;
  // Its short form would look like the whole workflow.
  const isShort =
    entry?.kind === "Workflow" &&
    entry.value.dismissed &&
    !data.tasks.some((t) => t.id === entry.value.taskId && !t.completed);
  if (historyFailed && (!entry || isShort))
    return (
      <>
        <Dialog.Title>Could not read its history</Dialog.Title>
        <CostState {...historyFailed} />
        <ClickNote on={[key(asked)]} />
      </>
    );
  // These are on the page of their project.
  if (
    !entry ||
    entry.kind === "Roadmap" ||
    entry.kind === "Lesson" ||
    entry.kind === "Compass" ||
    entry.kind === "Garden" ||
    entry.kind === "Own" ||
    entry.kind === "Refused" ||
    entry.kind === "Branch" ||
    entry.kind === "TeamLesson" ||
    entry.kind === "Tool" ||
    entry.kind === "Computer"
  )
    return (
      <>
        <Dialog.Title>Item no longer available</Dialog.Title>
        <ClickNote on={[key(asked)]} />
      </>
    );
  if (entry.kind === "Split")
    return (
      <>
        <Dialog.Title>{entry.value.title}</Dialog.Title>
        <SplitCard split={entry.value} source={entry} />
      </>
    );
  if (entry.kind === "End")
    return (
      <>
        <Dialog.Title>{entry.value.title}</Dialog.Title>
        <TaskEndCard end={entry.value} />
      </>
    );
  if (entry.kind === "Plan") return <PlanDetails plan={entry.value} />;
  const home = elsewhere ? undefined : project;
  if (isTask(entry))
    return (
      <TaskDetails {...{ entry, data, linked }} source={entry} project={home} />
    );
  return <Details key={key(entry)} entry={entry} data={data} project={home} />;
}

function Details({
  entry,
  data,
  project,
}: {
  entry: Extract<Entry, { kind: "Agent" | "PR" }>;
  data: Snapshot;
  // The project on screen, when it has this item.
  project?: DuckyProject;
}) {
  const { data: overview, open, projectId, show } = useDucky();
  const botOf = useBotOf();
  // Every agent, because another project can share the worktree.
  const { agents } = overview;
  const readOnly = !!projectId && entry.kind !== "Agent";
  const related = linked(entry, data);
  const bound = project ?? projectFor(entry, data);
  const { value: v } = entry;
  // The conversation of a project or of a task does no work to read, send or finish here.
  const chat = entry.kind === "Agent" && !!entry.value.chat;
  const there =
    entry.kind === "Agent"
      ? overview.names?.find((n) => n.local === entry.value.branch)
      : undefined;
  const talk =
    entry.kind === "Agent" && entry.value.talk
      ? talkSubject(entry.value, overview, data)
      : undefined;
  const away =
    entry.kind === "Agent" && nameOf(overview, computerOf(entry.value.id));
  const teammate = entry.kind === "Agent" && botOf(entry.value)?.name;
  // Where the start form would start it.
  const problem =
    entry.kind === "Agent"
      ? agentProblem(entry.value, overview)
      : placesProblem(entry, overview);
  const neighbours =
    entry.kind === "Agent" && entry.value.workspace
      ? agents.filter(
          (a) =>
            a.id !== entry.value.id &&
            a.workspace?.id === entry.value.workspace?.id,
        )
      : [];
  const row = (e: Entry) => (
    <button key={key(e)} className="row" onClick={() => open(e)}>
      <code>{e.kind === "PR" ? label(e, data) : e.kind}</code>
      <b>
        {e.value.title} {e.kind === "Agent" && <AgentBot agent={e.value} />}{" "}
        {e.kind === "PR" && unresolvedLabel(e.value) && (
          <small className="mt-1 block text-xs font-normal text-(--dim)">
            {unresolvedLabel(e.value)}
          </small>
        )}
      </b>
      {e.kind === "Agent" ? <Progress agent={e.value} /> : <ChevronRight />}
    </button>
  );
  return (
    <>
      <p className="label">
        {entry.kind === "PR" ? label(entry, data) : entry.kind}
      </p>
      <Dialog.Title>{v.title}</Dialog.Title>
      <ClickNote on={[key(entry)]} />
      {!demoMode &&
        entry.kind !== "Agent" &&
        v.url &&
        /^https:\/\//.test(v.url) && (
          <a href={v.url} rel="noreferrer" target="_blank">
            Open {codeNameAt(entry.value.url)} <ArrowUpRight />
          </a>
        )}
      {entry.kind === "Agent" && (
        <>
          <AgentLink agent={entry.value} />
          <p className="empty:hidden">
            <AgentBot agent={entry.value} detailed />
          </p>
          <div className="line">
            <span>
              <strong>{entry.value.provider}</strong>{" "}
              <small>{orchestratorNames[entry.value.orchestrator]}</small>
            </span>
            <ClickState on={[key(entry)]}>
              <Progress agent={entry.value} />
            </ClickState>
          </div>
          {chat && (
            <p className="about-task">
              This conversation {teammate && `with ${teammate} `}is about{" "}
              {talk ? (
                <About {...talk} projectId={bound?.id} />
              ) : (
                `${bound?.name ?? "a project"}, not about a task`
              )}
              . Read it in {orchestratorNames[entry.value.orchestrator]}.
            </p>
          )}
          {chat && bound && (
            <ChatName
              project={bound}
              conversation={conversationsOf(overview, bound).find(
                (c) => c.chat?.agentId === entry.value.id,
              )}
              from={entry}
            />
          )}
          {entry.value.unnamed && (
            <p className="wrap-anywhere">
              Its name was not set in{" "}
              {orchestratorNames[entry.value.orchestrator]}. Look for “
              {entry.value.title}” there.
            </p>
          )}
          <ProgressNote agent={entry.value} />
          <StartsAfter entry={entry} />
          <Cleared agent={entry.value} />
          <p className="wrap-anywhere">
            <AgentAccount agent={entry.value} />
          </p>
          <code>
            {[
              entry.value.workspace?.name,
              entry.value.stage,
              away && "On " + away,
              entry.value.cwd && pathOf(entry.value.cwd),
              entry.value.branch,
              there?.remote &&
                `On ${codeOf(entry.value.branchRepository).name}: ${there.remote}`,
              idOf(entry.value.id),
            ]
              .filter(Boolean)
              .join("\n")}
          </code>
          {neighbours.length > 0 && (
            <>
              <h2>Shares its worktree with</h2>
              {neighbours.map((a) => (
                <div className="line" key={a.id}>
                  <span className="break-anywhere">
                    {a.title} <small>{orchestratorNames[a.orchestrator]}</small>
                  </span>
                  <Progress agent={a} />
                </div>
              ))}
            </>
          )}
        </>
      )}
      {entry.kind === "PR" && (
        <>
          <PullDetails pr={entry.value} data={data} />
          <StartsAfter entry={entry} />
          <Conflicts prs={[entry.value]} data={data} project={project} />
          <Overlaps entry={entry} data={data} />
          <Findings prs={[entry.value]} data={data} project={project} />
          {bound && (
            <PullCause
              projectId={bound.id}
              number={entry.value.number}
              title={entry.value.title}
              taskIds={data.tasks
                .filter((t) => linksTask(entry.value, t))
                .map((t) => t.id)}
            />
          )}
        </>
      )}
      {entry.kind === "Agent" && <Overlaps entry={entry} data={data} />}
      {entry.kind === "Agent" && (
        <Publish agent={entry.value} data={data} source={entry} />
      )}
      {entry.kind === "Agent" && !chat && (
        <MarkFinished agent={entry.value} from={entry} />
      )}
      {bound && entry.kind === "PR" && (
        <div className="mb-4 flex flex-wrap gap-2">
          <ReviewButtons
            project={bound}
            pr={entry.value}
            disabled={!!formProblem(bound, overview)}
            start={(profile) =>
              show({ kind: "launch", profile, source: entry })
            }
          />
        </div>
      )}
      {bound && !chat && (
        <AgentActions project={bound} data={data} source={entry} />
      )}
      {entry.kind === "PR" &&
        entry.value.checks?.map((check, i) => (
          <div className="line" key={i}>
            {check.name}
            <Status tone={check.status}>{check.status}</Status>
          </div>
        ))}
      {related.length > 0 && (
        <>
          <h2>Linked work</h2>
          {related.map(row)}
        </>
      )}
      {entry.kind === "Agent" && !chat && <Answer agent={entry.value} />}
      {entry.kind === "Agent" && !chat && (
        <Changes agent={entry.value} data={data} open={open} />
      )}
      {readOnly || (entry.kind === "PR" && bound) ? null : entry.kind ===
        "Agent" ? (
        entry.value.status === "running" &&
        entry.value.canStop && (
          <button
            className="secondary failed"
            disabled={!!problem}
            title={problem}
            onClick={() => show({ kind: "stop", agent: entry.value })}
          >
            <Square />
            Stop
          </button>
        )
      ) : (
        <>
          <button
            className="primary"
            disabled={!!problem}
            onClick={() => show({ kind: "start", entry })}
          >
            <Zap />
            Start an agent
          </button>
          <Reason>{problem}</Reason>
        </>
      )}
    </>
  );
}

// The task of a conversation, on the page of its project.
const About = ({
  projectId,
  taskId,
  title,
}: ReturnType<typeof talkSubject> & { projectId?: string }) =>
  projectId && taskId ? (
    <button
      className="inline-action"
      onClick={() => {
        location.hash = taskHash(projectId, taskId, "agents");
      }}
    >
      {title}
    </button>
  ) : (
    title
  );

export const inspect: Popup<Props> = {
  className({ entry }, { locate }) {
    const { entry: found } = locate(entry);
    return !found ? "" : isTask(found) ? "drawer task-panel" : "drawer";
  },
  Content: Inspect,
};
