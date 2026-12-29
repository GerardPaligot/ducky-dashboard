import { isWritten } from "../../shared/tasks.ts";
import { crashesOf } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowUpRight,
  ChevronRight,
  Folders,
  ListChecks,
  Square,
  Zap,
} from "lucide-react";
import { z } from "zod";
import { client } from "../lib/client.ts";
import { demoMode, read, send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { AgentAccount } from "../components/Accounts.tsx";
import { AgentActions, ReviewButtons } from "../components/AgentActions.tsx";
import { AgentBot, useBotOf } from "../components/BotTag.tsx";
import { Answer } from "../components/Answer.tsx";
import { ChatName } from "../components/ChatName.tsx";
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
import { StartsAfter } from "../components/TaskPlans.tsx";
import { TaskHead, TaskScreen } from "../components/TaskScreen.tsx";
import { Checks, Reason, Status } from "../components/ui.tsx";
import { conversationsOf } from "../lib/chats.ts";
import { reviewLabel, unresolvedLabel } from "../lib/labels.ts";
import { taskHash } from "../lib/navigation.ts";
import { usePlanning } from "../lib/plans.ts";
import { type Popup } from "../lib/popup.ts";
import { type Linked } from "../lib/screen.ts";
import { crashProject } from "../lib/services.ts";
import { subjectOf } from "../lib/stage-subject.ts";
import { above, below } from "../../shared/stacks.ts";
import {
  checkoutOf,
  followedProblem,
  key,
  label,
  linked,
  prEntry,
  projectFor,
  projectProblem,
  toolProblem,
  type Entry,
} from "../lib/work.ts";
import { subjectOf as talkSubject } from "../lib/talks.ts";
import {
  activityLabels,
  prReasons,
  quietDays,
  readyLabel,
} from "../../shared/attention.ts";
import { codeNameAt, linksTask, repositoryOf } from "../../shared/links.ts";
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
      await send("/api/quiet", { url, updatedAt });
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
  const quiet = quietDays(pr) === undefined ? undefined : reasons.at(-1);
  return (
    <>
      <code>
        {pr.branch}
        {pr.baseRefName && " → " + pr.baseRefName}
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
        {pr.draft ? "Draft · " : ""}
        {reviewLabel[pr.review]}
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
            (isWritten(value.id) ? "Work" : "Task " + value.id)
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
  const { locate, project } = useDucky();
  const { data, elsewhere, entry } = locate(asked);
  // Kept here, because a plan that started leaves the list before the refusal.
  const planning = usePlanning();
  const refusal = planning.error && (
    <p className="failed" role="alert">
      {planning.error.message}
    </p>
  );
  // These are on the page of their project.
  if (
    !entry ||
    entry.kind === "Roadmap" ||
    entry.kind === "Lesson" ||
    entry.kind === "Compass" ||
    entry.kind === "Branch"
  )
    return (
      <>
        <Dialog.Title>Item no longer available</Dialog.Title>
        {refusal}
      </>
    );
  if (entry.kind === "Plan")
    return (
      <>
        <PlanDetails plan={entry.value} planning={planning} />
        {refusal}
      </>
    );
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
  entry: Extract<Entry, { kind: "Agent" | "PR" | "Issue" }>;
  data: Snapshot;
  // The project on screen, when it has this item.
  project?: DuckyProject;
}) {
  const { data: overview, open, projectId, show } = useDucky();
  const botOf = useBotOf();
  // Every agent, because another project can share the worktree.
  const { agents } = overview;
  // Where a run starts. A project page starts its agents in another way, but not the one
  // that investigates a crash.
  const checkout = checkoutOf(overview)?.repository;
  const readOnly = !!projectId && !["Agent", "Issue"].includes(entry.kind);
  const related = linked(entry, data);
  const bound =
    entry.kind === "PR" || entry.kind === "Agent"
      ? (project ?? projectFor(entry, data))
      : undefined;
  const issue = entry.kind === "Issue" ? entry.value : undefined;
  const crashed = issue && crashProject(issue, overview, project?.id);
  const trace = useQuery({
    queryKey: ["trace", key(entry)],
    enabled: false,
    retry: false,
    queryFn: () =>
      read(
        "/api/trace?" +
          new URLSearchParams({ app: issue?.app ?? "", id: issue?.id ?? "" }),
        z.object({ trace: z.string() }),
      ),
  });
  const { value: v } = entry;
  // The conversation of a project or of a task does no work to read, send or finish here.
  const chat = entry.kind === "Agent" && !!entry.value.chat;
  const talk =
    entry.kind === "Agent" && entry.value.talk
      ? talkSubject(entry.value, overview, data)
      : undefined;
  const teammate = entry.kind === "Agent" && botOf(entry.value)?.name;
  // Where the start form would start it.
  const problem =
    entry.kind === "Agent"
      ? toolProblem(entry.value.orchestrator, overview)
      : crashed
        ? projectProblem(crashed, overview)
        : followedProblem(overview);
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
  // Global runs start in this checkout, so they cannot work on another
  // repository's PR or issue.
  const foreign =
    entry.kind === "PR" &&
    !bound &&
    checkout &&
    repositoryOf(entry.value.url) !== checkout.toLowerCase()
      ? "This PR is in another repository. Start an agent from its project."
      : undefined;
  return (
    <>
      <p className="label">
        {entry.kind === "PR" ? label(entry, data) : entry.kind}
      </p>
      <Dialog.Title>{v.title}</Dialog.Title>
      {!demoMode &&
        entry.kind !== "Agent" &&
        v.url &&
        /^https:\/\//.test(v.url) && (
          <a href={v.url} rel="noreferrer" target="_blank">
            Open{" "}
            {entry.kind === "PR"
              ? codeNameAt(entry.value.url)
              : crashesOf(entry.value.app).name}{" "}
            <ArrowUpRight />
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
            <Progress agent={entry.value} />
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
              entry.value.cwd,
              entry.value.branch,
              entry.value.id,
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
      {entry.kind === "Issue" && (
        <>
          <p>
            {crashed && crashed.name + " · "}
            {entry.value.kind.toUpperCase()} · {entry.value.users ?? "—"} users
            · {entry.value.events ?? "—"} events
          </p>
          <code>{entry.value.version}</code>
          {entry.value.details && <pre>{entry.value.details}</pre>}
          {!demoMode && (
            <>
              <button
                className="secondary"
                disabled={trace.isFetching}
                onClick={() => trace.refetch()}
              >
                Sample report
              </button>
              {trace.isError ? (
                <p role="alert">Sample unavailable</p>
              ) : (
                trace.data?.trace && <pre>{trace.data.trace}</pre>
              )}
            </>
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
            disabled={!!projectProblem(bound, overview)}
            start={(profile) =>
              show({ kind: "launch", profile, source: entry })
            }
          />
        </div>
      )}
      {bound && !chat && (entry.kind === "PR" || entry.kind === "Agent") && (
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
      {!readOnly && foreign && <p>{foreign}</p>}
      {readOnly ||
      foreign ||
      (entry.kind === "PR" && bound) ? null : entry.kind === "Agent" ? (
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
            {entry.kind === "Issue" ? "Investigate" : "Run"} with dstack
          </button>
          <Reason projectId={crashed?.id}>{problem}</Reason>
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
        location.hash = taskHash(projectId, taskId);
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
