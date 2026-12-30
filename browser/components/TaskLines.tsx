import { openedTerminal } from "../../shared/launches.ts";
import { ArrowUpRight, Bot, ChevronRight, GitPullRequest } from "lucide-react";
import { Fragment, type ComponentType, type ReactNode } from "react";
import { remoteName } from "../../shared/branches.ts";
import {
  assignedTaskIds,
  codeNameAt,
  pullsProblem,
  repositoryOf,
} from "../../shared/links.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { botUse } from "../../shared/schema/kinds.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { type Drafts } from "../lib/drafts.ts";
import { useDucky } from "../lib/ducky.ts";
import { reviewLabel, unresolvedLabel } from "../lib/labels.ts";
import { type LineId } from "../lib/navigation.ts";
import { type Planning } from "../lib/plans.ts";
import { kindsOf, lastCommitOf } from "../lib/stage-line-comments.ts";
import { historyOf } from "../lib/stage-line-history.ts";
import { workOf } from "../lib/stage-line-overlaps.ts";
import { screensOf } from "../lib/stage-line-screens.ts";
import { familyOf } from "../lib/stage-line-tasks.ts";
import { type Line as TaskLineState } from "../lib/stage-line.ts";
import { askersOf } from "../lib/stage-now.ts";
import { runWords } from "../lib/stage-words.ts";
import {
  age,
  agentEntry,
  byProgress,
  key,
  prEntry,
  pullLabel,
  taskEntry,
} from "../lib/work.ts";
import { AgentLink } from "./AgentLink.tsx";
import { BlockedAgents } from "./BlockedAgents.tsx";
import { BotPicture, BotTag, useBotOf } from "./BotTag.tsx";
import { Conflicts } from "./Conflicts.tsx";
import { DesignHistory } from "./DesignHistory.tsx";
import { DesignReview } from "./DesignReview.tsx";
import { FinalChecks, Unsent } from "./FinalChecks.tsx";
import { PullImprovements } from "./Improvements.tsx";
import { Findings } from "./Findings.tsx";
import { GoalHistory } from "./Goal.tsx";
import { Line } from "./Line.tsx";
import { LocalFindings } from "./LocalFindings.tsx";
import { MergeButton } from "./Merge.tsx";
import { Overlaps } from "./Overlaps.tsx";
import { FinishedAgents, Progress, ProgressNote } from "./Progress.tsx";
import { PlanStep } from "./PlanStep.tsx";
import { Publish } from "./Publish.tsx";
import { ResultHistory } from "./ResultCard.tsx";
import { ProofList } from "./ProofList.tsx";
import { Reports } from "./Reports.tsx";
import { type CardProps, type PartProps } from "./RunCard.tsx";
import { Screenshots } from "./Screenshots.tsx";
import { usePullStart } from "./TaskCard.tsx";
import { Deeds, Talk } from "./Talk.tsx";
import { TaskCosts } from "./TaskCosts.tsx";
import { PlannedAgent, StartsAfter } from "./TaskPlans.tsx";
import { TaskRelations } from "./TaskState.tsx";
import { TaskResults } from "./TaskResults.tsx";
import { byHandOn, RunNotes, RunSteps } from "./TaskWorkflow.tsx";
import { Reason, Status } from "./ui.tsx";

type Props = PartProps & {
  drafts: Drafts;
  planning: Planning;
  see: CardProps["see"];
};

type Shown = { title: string; Content: ComponentType<Props> };

// What each line has once it is open.
const lines: Record<LineId, Shown> = {
  design: {
    title: "Design",
    Content: ({ subject: { design } }) =>
      design && <DesignReview key={design.id} design={design} />,
  },
  decisions: { title: "Decisions", Content: DecisionsLine },
  proof: {
    title: "Proof",
    Content: ({ subject }) =>
      subject.run && (
        <ProofList run={subject.run} last={lastCommitOf(subject)} />
      ),
  },
  reports: {
    title: "Reports",
    Content: ({ see, subject }) =>
      subject.run && (
        <Reports
          run={subject.run}
          last={lastCommitOf(subject)}
          seeProof={see("proof")}
        />
      ),
  },
  comments: { title: "Review comments", Content: CommentsLine },
  screens: {
    title: "Screens",
    Content: ({ subject }) => <Screenshots urls={screensOf(subject)} />,
  },
  steps: { title: "Steps", Content: StepsLine },
  plan: { title: "Plan", Content: PlanStep },
  agents: { title: "Agents", Content: AgentsLine },
  pulls: { title: "Pull requests", Content: PullsLine },
  overlaps: {
    title: "Same files as another task",
    Content({ subject }) {
      const entry = workOf(subject);
      return entry && <Overlaps entry={entry} data={subject.view} />;
    },
  },
  tasks: { title: "Linked tasks", Content: TasksLine },
  costs: {
    title: "Cost and results",
    Content: ({ subject: { project, prs, task } }) =>
      project &&
      task && (
        <>
          <TaskCosts project={project} task={task} />
          <TaskResults project={project} task={task} prs={prs} />
        </>
      ),
  },
  history: { title: "History", Content: HistoryLine },
};

// One line of a task.
export function TaskLine({
  id,
  line,
  open,
  read,
  toggle,
  ...props
}: Props & {
  id: LineId;
  // Absent once an open line has nothing to say any more.
  line?: TaskLineState;
  open: boolean;
  // It was open before.
  read: boolean;
  toggle: () => void;
}) {
  const { title, Content } = lines[id];
  return (
    <Line
      {...{ id, open, read, title, toggle }}
      result={line?.result ?? "Nothing to show now"}
      tone={line?.tone}
    >
      <Content {...props} />
    </Line>
  );
}

function DecisionsLine({ drafts, see, stage, subject }: Props) {
  const { completion, design, earlier, run, talk } = subject;
  return (
    <>
      {askersOf(stage.now, subject).map((asker) => (
        <Unsent
          key={asker.id + ("events" in asker)}
          drafts={drafts.left(asker, stage.now)}
          remove={(draft) => drafts.remove(asker, draft)}
        />
      ))}
      <Unsent
        about="You wrote it about a goal of the bot."
        drafts={drafts.leftGoals(subject)}
        remove={({ check }) => drafts.writeGoal(check, { text: "" })}
      />
      {completion && (
        <>
          {[completion, ...earlier].map((ended) => (
            <ResultHistory key={ended.id} completion={ended} />
          ))}
        </>
      )}
      {run?.checks && (
        <FinalChecks
          checks={run.checks}
          reports={run.reports}
          seeReports={see("reports")}
        />
      )}
      <BlockedAgents {...{ design, run }} />
      {talk && <Deeds actions={talk.actions} />}
    </>
  );
}

function CommentsLine({ change, project, source, subject }: Props) {
  const { prs, run, task, view } = subject;
  const from = source ?? (task && taskEntry(task));
  const kinds = run && kindsOf(run);
  return (
    <>
      {/* The closed line has no room for all of it on a phone. */}
      {kinds && <p className="kinds-on-phone">{kinds}</p>}
      {run?.local && (
        <LocalFindings run={{ ...run, local: run.local }} change={change} />
      )}
      {run && !run.local && <PullImprovements run={run} />}
      <Findings prs={prs} data={view} project={project} from={from} />
      {prs.map(
        (pr) =>
          !!pr.unresolved && (
            <p key={pr.url}>
              {pullLabel(pr.number, repositoryOf(pr.url), view)}:{" "}
              {unresolvedLabel(pr)}.{" "}
              <a href={pr.url} target="_blank" rel="noreferrer">
                Read them on {codeNameAt(pr.url)} <ArrowUpRight />
              </a>
            </p>
          ),
      )}
    </>
  );
}

function StepsLine({ change, stage, subject: { overview, run } }: Props) {
  if (!run) return null;
  const { now } = stage;
  const { label, text, tone } = runWords(run, overview);
  // The card already says it about its own workflow.
  const said = now.kind === "run" && now.run.id === run.id;
  return (
    <>
      {!said && (
        <>
          <Status tone={tone}>{label}</Status>
          {text && <p>{text}</p>}
          <RunNotes run={run} />
          <p className="empty:hidden">{byHandOn(run)}</p>
        </>
      )}
      <RunSteps run={run} change={change} />
    </>
  );
}

function AgentsLine({ planning, source, stage, subject }: Props) {
  // Only the overview has the bots.
  const { data, open } = useDucky();
  const botOf = useBotOf();
  const { agents, missing, task, taskId, view } = subject;
  const { left, finished } = byProgress(agents);
  const { now } = stage;
  const plans = subject.plans.filter(
    (p) => now.kind !== "plan" || now.plan.id !== p.id,
  );
  const row = (a: Agent) => {
    const start = view.assignments?.find(
      (x) => x.agentId === a.id && (!taskId || x.taskId === taskId),
    );
    const bot = botOf(a);
    const use = start && profileOf(start.profile).label;
    const role = bot
      ? start
        ? botUse(bot, start.profile)
        : bot.name
      : use === a.title
        ? "Assigned"
        : (use ??
          (!taskId || assignedTaskIds(a, view).includes(taskId)
            ? "Linked"
            : "Same name"));
    return (
      <Fragment key={a.id}>
        <div className="session">
          <button className="row" onClick={() => open(agentEntry(a))}>
            {bot ? <BotPicture picture={bot.picture} /> : <Bot />}
            <b>
              <span>{a.title}</span>
              <small>
                {a.provider} · {orchestratorNames[a.orchestrator]} · {role}{" "}
                {start?.prNumber && "· #" + start.prNumber}
              </small>
            </b>
            <Progress agent={a} />
          </button>
          <AgentLink agent={a} />
        </div>
        <ProgressNote agent={a} />
        <Publish agent={a} data={view} source={source} />
      </Fragment>
    );
  };
  return (
    <>
      <Talk subject={subject} />
      {left.map(row)}
      {missing.map((x) => {
        const bot = data.bots?.find((b) => b.id === x.botId);
        return (
          <div key={x.requestId} className="line">
            <span>
              {bot ? (
                <BotTag bot={bot} use={x.profile} />
              ) : (
                profileOf(x.profile).label
              )}{" "}
              · {x.provider} {x.prNumber && "· #" + x.prNumber}
            </span>
            <span className={x.status === "failed" ? "failed" : "waiting"}>
              {x.terminal
                ? openedTerminal(x.orchestrator)
                : x.status === "uncertain"
                  ? `Unconfirmed. Check ${orchestratorNames[x.orchestrator]} before retrying.`
                  : x.status === "started"
                    ? "Started · Agent unavailable"
                    : x.status}
            </span>
          </div>
        );
      })}
      {plans.length > 0 && planning.error && (
        <p role="alert" className="failed">
          {planning.error.message}
        </p>
      )}
      {task && plans.length > 0 && (
        <section
          aria-label={plans.length > 1 ? "Planned agents" : "Planned agent"}
        >
          {plans.map((plan) => (
            <PlannedAgent
              key={plan.id}
              plan={plan}
              planning={planning}
              from={taskEntry(task)}
            />
          ))}
        </section>
      )}
      <FinishedAgents agents={finished} row={row} />
    </>
  );
}

function PullsLine(props: Props) {
  const { project, source, subject } = props;
  const { prs, run, task, view } = subject;
  const unread = pullsProblem(view.errors);
  const { pull } = run ?? {};
  return (
    <>
      {prs.map((pr) => (
        <PullRow key={pr.url} {...props} pr={pr} />
      ))}
      <Conflicts
        prs={prs}
        data={view}
        project={project}
        from={source ?? (task && taskEntry(task))}
      />
      {!prs.length && pull && (
        <p>
          <a href={pull.url} target="_blank" rel="noreferrer">
            Open #{pull.number} <ArrowUpRight />
          </a>
        </p>
      )}
      {unread && <p role="alert">{unread}</p>}
    </>
  );
}

function PullRow({ pr, ...props }: Props & { pr: PR }) {
  const { data, open } = useDucky();
  const { bound, problem, start } = usePullStart(pr, props);
  const refused = data.names?.find((n) => n.local === pr.branch)?.refused;
  const action = (label: string, profile: "ci-fixer" | "review-fixer") => (
    <button
      className="secondary"
      disabled={!!problem}
      onClick={() => start(profile)}
    >
      {label}
    </button>
  );
  const fixes: ReactNode = bound && (
    <>
      {pr.ci === "failed" && action("Fix CI", "ci-fixer")}
      {(pr.review === "changes" || !!pr.unresolved) &&
        action("Address feedback", "review-fixer")}
    </>
  );
  return (
    <div className="task-pr">
      <button className="row" onClick={() => open(prEntry(pr))}>
        <GitPullRequest />
        <b>
          <span>#{pr.number}</span> {pr.title}
          <small>
            {remoteName(pr)} · {pr.draft ? "Draft" : reviewLabel[pr.review]}
          </small>
          {unresolvedLabel(pr) && <small>{unresolvedLabel(pr)}</small>}
          {refused && (
            <small className="whole">
              The branch keeps this name, because Ducky refused those of the
              bot. {refused}
            </small>
          )}
        </b>
        {pr.ci && <span className={pr.ci}>CI {pr.ci}</span>}
      </button>
      <div className="flex flex-wrap gap-2 empty:hidden">
        <MergeButton pr={pr} source={props.source} />
        {fixes}
      </div>
      <Reason>{problem}</Reason>
    </div>
  );
}

function TasksLine({ subject }: Props) {
  const { open } = useDucky();
  const { task, view } = subject;
  if (!task) return null;
  return (
    <>
      <StartsAfter entry={taskEntry(task)} />
      <TaskRelations task={task} data={view} open={open} />
      {familyOf(subject).map((t) => (
        <button key={t.id} className="row" onClick={() => open(taskEntry(t))}>
          <code>{task.parentId === t.id ? "Parent" : "Subtask"}</code>
          <b>{t.title}</b>
          <span>{t.completed ? "Completed" : "Open"}</span>
        </button>
      ))}
    </>
  );
}

function HistoryLine({ subject }: Props) {
  const { open } = useDucky();
  const { design } = subject;
  return (
    <>
      {design && <DesignHistory design={design} />}
      <GoalHistory subject={subject} />
      {historyOf(subject).map(({ entry, label, at }) => (
        <button key={key(entry)} className="row" onClick={() => open(entry)}>
          <code>{age(at)}</code>
          <b>
            {label} · {entry.value.title}
          </b>
          <ChevronRight />
        </button>
      ))}
    </>
  );
}
