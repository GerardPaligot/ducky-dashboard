import { Dialog } from "@base-ui/react/dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowUpRight, ChevronRight, Square, Zap } from "lucide-react";
import { Fragment } from "react";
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
  FinishedAgents,
  MarkFinished,
  Progress,
  ProgressNote,
} from "../components/Progress.tsx";
import { MergeButton, MergeState } from "../components/Merge.tsx";
import { Overlaps } from "../components/Overlaps.tsx";
import { Publish } from "../components/Publish.tsx";
import { Screenshots } from "../components/Screenshots.tsx";
import { TaskResults } from "../components/TaskResults.tsx";
import { TaskRelations, TaskState } from "../components/TaskState.tsx";
import { Talk } from "../components/Talk.tsx";
import { TaskCleanup } from "../components/TaskCleanup.tsx";
import {
  StartsAfter,
  TaskPlans,
  usePlansOf,
} from "../components/TaskPlans.tsx";
import { DesignDetails, TaskDesign } from "../components/DesignReview.tsx";
import { RunDetails, TaskWorkflow } from "../components/TaskWorkflow.tsx";
import { Checks, Reason, Status } from "../components/ui.tsx";
import { conversationsOf } from "../lib/chats.ts";
import { reviewLabel, unresolvedLabel } from "../lib/labels.ts";
import { usePlanning } from "../lib/plans.ts";
import { type Popup } from "../lib/popup.ts";
import { crashProject } from "../lib/services.ts";
import { above, below } from "../../shared/stacks.ts";
import {
  agentEntry,
  byProgress,
  checkoutOf,
  followedProblem,
  taskCheckout,
  key,
  label,
  linked,
  prEntry,
  projectFor,
  projectProblem,
  pullUrls,
  sourceProblem,
  taskEntry,
  toolProblem,
  type Entry,
} from "../lib/work.ts";
import { taskHash } from "../lib/navigation.ts";
import { subjectOf } from "../lib/talks.ts";
import {
  activityLabels,
  prReasons,
  quietDays,
  readyLabel,
} from "../../shared/attention.ts";
import { linksTask, repositoryOf, taskPRs } from "../../shared/links.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { handlesConflicts } from "../../shared/workflows.ts";
import {
  inProject,
  issueRepository,
  trackerNames,
  trackerOf,
} from "../../shared/tasks.ts";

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

type Props = { entry: Entry };

function Inspect({ entry: asked }: Props) {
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
  if (entry.kind === "Workflow") return <RunDetails run={entry.value} />;
  if (entry.kind === "Design") return <DesignDetails design={entry.value} />;
  return (
    <Details
      key={key(entry)}
      entry={entry}
      data={data}
      project={elsewhere ? undefined : project}
    />
  );
}

function Details({
  entry,
  data,
  project,
}: {
  entry: Exclude<
    Entry,
    { kind: "Plan" | "Workflow" | "Design" | "Roadmap" | "Lesson" | "Branch" }
  >;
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
  const planned =
    usePlansOf(entry.kind === "Task" ? entry.value : undefined, data).length >
    0;
  const bound =
    entry.kind === "PR" || entry.kind === "Agent"
      ? (project ?? projectFor(entry, data))
      : undefined;
  // The project that holds its results.
  const recorded =
    entry.kind === "Task" ? (project ?? projectFor(entry, data)) : bound;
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
      ? subjectOf(entry.value, overview, data)
      : undefined;
  const teammate = entry.kind === "Agent" && botOf(entry.value)?.name;
  // Where the start form would start it.
  const home =
    entry.kind === "Task"
      ? taskCheckout(entry.value, overview)
      : crashed?.sourceId;
  const problem =
    entry.kind === "Agent"
      ? toolProblem(entry.value.orchestrator, overview)
      : home
        ? sourceProblem(overview.sources?.find((s) => s.id === home))
        : followedProblem(overview);
  const publish = (agent: Agent) => (
    <Publish
      agent={agent}
      data={data}
      ask={(agent) => show({ kind: "publish", agent, source: entry })}
    />
  );
  const neighbours =
    entry.kind === "Agent" && entry.value.workspace
      ? agents.filter(
          (a) =>
            a.id !== entry.value.id &&
            a.workspace?.id === entry.value.workspace?.id,
        )
      : [];
  const workers = related.flatMap((e) => (e.kind === "Agent" ? [e.value] : []));
  // Only a task puts its finished agents apart.
  const { left, finished } =
    entry.kind === "Task"
      ? byProgress(workers)
      : { left: workers, finished: [] };
  const row = (e: Entry) => (
    <Fragment key={key(e)}>
      <button className="row" onClick={() => open(e)}>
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
      {entry.kind === "Task" && e.kind === "Agent" && (
        <>
          <ProgressNote agent={e.value} />
          {publish(e.value)}
        </>
      )}
      {entry.kind === "Task" && e.kind === "PR" && (
        <div className="mb-3 empty:hidden">
          <MergeButton pr={e.value} source={entry} />
        </div>
      )}
    </Fragment>
  );
  // Global runs start in this checkout, so they cannot work on another
  // repository's PR or issue.
  const foreign =
    entry.kind === "PR" &&
    !bound &&
    checkout &&
    repositoryOf(entry.value.url) !== checkout.toLowerCase()
      ? "This PR is in another repository. Start an agent from its project."
      : entry.kind === "Task" &&
          issueRepository(entry.value.id) &&
          !projectFor(entry, data)
        ? data.projects?.some((p) => inProject(entry.value, p))
          ? "Several projects hold this task. Start an agent from one of them."
          : "Link this repository as a project first."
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
            {entry.kind === "Task"
              ? trackerNames[trackerOf(entry.value.id)]
              : entry.kind === "PR"
                ? "GitHub"
                : "Play Console"}{" "}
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
      {entry.kind === "Task" && (
        <>
          <p>
            {entry.value.completed && "Completed · "}
            {entry.value.projects?.map((project) => project.name).join(", ") ||
              entry.value.project ||
              "No project"}{" "}
            · {entry.value.due || "No due date"}
            {entry.value.author && " · Opened by " + entry.value.author}
            <TaskState task={entry.value} data={data} />
          </p>
          <TaskCleanup task={entry.value} />
          <TaskDesign taskId={entry.value.id} />
          <TaskPlans task={entry.value} view={data} />
          <StartsAfter entry={entry} />
          <TaskWorkflow taskId={entry.value.id} source={entry} />
          <Talk task={entry.value} />
          <Conflicts
            prs={taskPRs(entry.value.id, data)}
            data={data}
            project={project}
            from={entry}
          />
          <Overlaps entry={entry} data={data} />
          <Findings
            prs={taskPRs(entry.value.id, data)}
            data={data}
            project={project}
            from={entry}
          />
          <Screenshots urls={pullUrls(entry.value.id, data, overview)} />
          <TaskRelations task={entry.value} data={data} open={open} />
          {data.tasks
            .filter(
              (t) =>
                t.id === entry.value.parentId || t.parentId === entry.value.id,
            )
            .map((t) => (
              <button
                key={t.id}
                className="row"
                onClick={() => open(taskEntry(t))}
              >
                <code>
                  {t.id === entry.value.parentId ? "Parent" : "Subtask"}
                </code>
                <b>{t.title}</b>
                <ChevronRight />
              </button>
            ))}
          {recorded && (
            <TaskResults
              project={recorded}
              task={entry.value}
              prs={taskPRs(entry.value.id, data)}
            />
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
          {recorded && (
            <PullCause
              projectId={recorded.id}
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
      {entry.kind === "Agent" && publish(entry.value)}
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
          {related.filter((e) => e.kind !== "Agent").map(row)}
          {left.map((a) => row(agentEntry(a)))}
          <FinishedAgents agents={finished} row={(a) => row(agentEntry(a))} />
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
            {planned
              ? "Start another agent"
              : (entry.kind === "Issue" ? "Investigate" : "Run") +
                " with dstack"}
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
}: ReturnType<typeof subjectOf> & { projectId?: string }) =>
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
  className: ({ entry }, { locate }) => (locate(entry).entry ? "drawer" : ""),
  Content: Inspect,
};
