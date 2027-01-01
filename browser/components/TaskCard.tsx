import { ClickNote } from "./ClickNotes.tsx";
import { agentsOff, hasAgents } from "../../shared/services.ts";
import { WrittenDone } from "./FinishedWork.tsx";
import { Bot, GitMerge, Play, Plus, ScrollText } from "lucide-react";
import { type ComponentType, type ReactNode } from "react";
import { canFixFeedback } from "../../shared/launch.ts";
import { repositoryOf } from "../../shared/links.ts";
import { mergeRefusal } from "../../shared/merge.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { below } from "../../shared/stacks.ts";
import {
  inProject,
  taskRepository,
  isWritten,
  startsInProject,
} from "../../shared/tasks.ts";
import { answerableDesigner } from "../../shared/state/blocked.ts";
import { useDucky } from "../lib/ducky.ts";
import { isStep } from "../../shared/state/planned.ts";
import { isPart } from "../../shared/state/splits.ts";
import { type Need, type Now } from "../../shared/state/stage-now.ts";
import { placesProblem } from "../lib/run-places.ts";
import { isLanded } from "../../shared/state/stage-subject.ts";
import { aboutWork } from "../../shared/state/step-row.ts";
import {
  agentEntry,
  designEntry,
  ago,
  fixOf,
  prEntry,
  projectFor,
  sourceProblem,
  taskCheckout,
  taskEntry,
} from "../../shared/state/work.ts";
import { formProblem } from "../../shared/state/computers.ts";
import { reuseProblem, ReviewButtons } from "./AgentActions.tsx";
import { AgentLink } from "./AgentLink.tsx";
import { AgentAnswer } from "./BlockedAgents.tsx";
import { AgentBot, BotTag } from "./BotTag.tsx";
import { MergeButton, MergeNote } from "./Merge.tsx";
import { OutsideNotice } from "./Outside.tsx";
import { canPublish } from "../../shared/publish.ts";
import { Publish } from "./Publish.tsx";
import { ResultCard } from "./ResultCard.tsx";
import { RunCard, type CardProps, type PartProps } from "./RunCard.tsx";
import { CardTimes } from "./StepTime.tsx";
import { TaskCleanup } from "./TaskCleanup.tsx";
import { nobodyYet, PlannedAgent } from "./TaskPlans.tsx";
import { ProofResult } from "./ProofList.tsx";
import { FirstScreenshots } from "./Screenshots.tsx";
import { canMark, MarkDone } from "./TaskEnd.tsx";
import { BlockedBy } from "./TaskState.tsx";
import { EndRun } from "./TaskWorkflow.tsx";
import { Reason, Status } from "./ui.tsx";
import { WithoutYou } from "./WithoutYou.tsx";

type Props = CardProps;

type Of<Kind extends Now["kind"]> = Extract<Now, { kind: Kind }>;

// What each card shows under its first words. It has one main button at most, and two
// others.
const cards: { [Kind in Now["kind"]]: ComponentType<Of<Kind> & Props> } = {
  design: DesignCard,
  result: ({ completion, ending, source, subject, write, written }) => (
    <ResultCard
      // Another question starts with its own field.
      key={`${completion.id} ${completion.events.length}`}
      {...{ completion, source, subject, write, written }}
      change={ending}
    />
  ),
  run: RunCard,
  plan: PlanCard,
  agent: AgentCard,
  pull: PullCard,
  agents: AgentsCard,
  unread: () => (
    <p>Until then, Ducky cannot say if somebody works on this task.</p>
  ),
  completed: ({ subject: { task } }) => (
    <div className="now-buttons">{task && <TaskCleanup task={task} />}</div>
  ),
  start: StartCard,
};

// The cards about work that goes on or waits.
const timed: Now["kind"][] = [
  "design",
  "result",
  "run",
  "plan",
  "agent",
  "pull",
  "agents",
];

function SubjectTimes({
  subject: { run, taskId },
}: Pick<PartProps, "subject">) {
  const { data, pulls } = useDucky();
  return (
    <CardTimes about={aboutWork({ taskId, workId: run?.id }, data, pulls)} />
  );
}

// Where the work is, what it needs from the owner and what to click.
export function TaskCard({
  others,
  choose,
  more,
  setMore,
  changed,
  showNew,
  ...props
}: Props & {
  // The other things that need the owner now. The stage can be the one from before the
  // owner started to write.
  others: Need[];
  choose: (id: string) => void;
  more: boolean;
  setMore: (open: boolean) => void;
  showNew: () => void;
}) {
  const { stage } = props;
  const readText = useReadText(props.subject.task);
  const { free, now, silence, words } = stage;
  const { label, since, text, tone } = words;
  const at = ago(since);
  const Content = cards[now.kind] as ComponentType<Now & Props>;
  const { task, taskId } = props.subject;
  // The card of a task that nobody began says it itself.
  const isSaid = now.kind === "start" && now.state?.kind === "text";
  return (
    <>
      {task && !isSaid && <OutsideNotice task={task} read={readText} />}
      <section className="task-now" aria-label="Now" tabIndex={-1}>
        <div role="status">
          {changed && (
            <p className="now-changed">
              This changed while you were writing.{" "}
              <button className="inline-action" onClick={showNew}>
                Show what is new
              </button>
            </p>
          )}
        </div>
        <div className="now-head">
          <Status tone={tone}>{label}</Status>
          {at !== "—" && <small>{at}</small>}
        </div>
        {text && <p className="now-text">{text}</p>}
        {silence && (
          <p className="waiting">{silence} This is what Ducky knew before.</p>
        )}
        {timed.includes(now.kind) && <SubjectTimes subject={props.subject} />}
        <Content {...now} {...props} changed={changed} />
        {free && (
          <p className="muted">
            Nobody works on it now, so the lists say “Ready”.
          </p>
        )}
        <ClickNote on={[stage.id, ...(taskId ? ["Task:" + taskId] : [])]} />
        {others.length > 0 && (
          <ul className="now-others" aria-label="Also on this task">
            {others.map(({ id, now, reason, tone }) => (
              <li key={id}>
                <button className="row" onClick={() => choose(id)}>
                  <Status tone={tone}>{reason}</Status>
                  <b>{nameOf(now)}</b>
                </button>
              </li>
            ))}
          </ul>
        )}
        <More {...props} open={more} setOpen={setMore} />
      </section>
    </>
  );
}

function nameOf(now: Now) {
  switch (now.kind) {
    case "agent":
      return now.agent.title;
    case "pull":
      return `#${now.pr.number} ${now.pr.title}`;
    case "plan":
      return isStep(now.plan)
        ? now.plan.roadmap.steps.length > 1
          ? "A step of its plan"
          : "Its plan"
        : "Its planned agent";
    case "design":
      return "Its design";
    case "result":
      return "Its result";
    default:
      return "Its workflow";
  }
}

function DesignCard({
  design,
  see,
  change,
  write,
  written,
}: Of<"design"> & Props) {
  const { data } = useDucky();
  const { builder, designer, state } = design;
  const bot = data.bots?.find((b) => b.id === designer.botId);
  const read = see("design");
  const asking = answerableDesigner(design);
  const who = bot ? <BotTag bot={bot} /> : "an agent without a bot";
  if (asking)
    return (
      <>
        <p>Asked by {who}, before it writes the design</p>
        <WithoutYou entry={designEntry(design)} taken={asking.block} />
        <AgentAnswer
          {...{ id: builder.requestId, asking, change, written, write }}
        />
      </>
    );
  return (
    <>
      <p>
        {state.kind === "working" ? "Its designer is " : "Written by "}
        {who}
      </p>
      <WithoutYou entry={designEntry(design)} />
      <div className="now-buttons">
        <button
          className={state.kind === "working" ? "secondary" : "primary"}
          onClick={read}
        >
          {state.kind === "working" ? "See the design" : "Read the design"}
        </button>
      </div>
    </>
  );
}

function PlanCard({ plan, subject }: Of<"plan"> & Props) {
  return (
    <section aria-label="Planned agent">
      <PlannedAgent plan={plan} from={taskEntry(subject.task!)} said />
    </section>
  );
}

function AgentCard({ agent, source, subject }: Of<"agent"> & Props) {
  const { open } = useDucky();
  const publishes = canPublish(agent);
  // The conversation of the task. Ducky does not show its messages.
  if (agent.talk)
    return (
      <>
        <p>
          <b>{agent.title}</b>
        </p>
        <div className="now-buttons">
          <AgentLink agent={agent} />
        </div>
      </>
    );
  return (
    <>
      <p>
        <b>{agent.title}</b> <AgentBot agent={agent} />
      </p>
      <div className="now-buttons">
        <Publish
          agent={agent}
          data={subject.view}
          source={source}
          main={!agent.unsent?.blocked}
        />
        <button
          className={
            publishes && !agent.unsent?.blocked ? "secondary" : "primary"
          }
          onClick={() => open(agentEntry(agent))}
        >
          See its last message
        </button>
        <AgentLink agent={agent} />
      </div>
    </>
  );
}

function AgentsCard({ agents, source, subject }: Of<"agents"> & Props) {
  const { open } = useDucky();
  const [first] = agents;
  if (!first) return null;
  return (
    <>
      <p>
        <b>{first.title}</b> <AgentBot agent={first} />
        {agents.length > 1 && ` and ${agents.length - 1} more`}
      </p>
      {/* What became of the last request to open a pull request. */}
      <Publish agent={first} data={subject.view} source={source} />
      <div className="now-buttons">
        <button className="secondary" onClick={() => open(agentEntry(first))}>
          See its work
        </button>
        <AgentLink agent={first} />
      </div>
    </>
  );
}

// The project of a pull request, and how to start an agent on it. The form returns to the
// task.
export function usePullStart(pr: PR, { project, source, subject }: PartProps) {
  const { data, show } = useDucky();
  const entry = prEntry(pr);
  const bound = project ?? subject.project ?? projectFor(entry, subject.view);
  const from = source ?? (subject.task && taskEntry(subject.task));
  return {
    bound,
    problem: formProblem(bound, data),
    // The form offers the author of a pull request only when it is about that pull
    // request, and starts an agent of the task only when it is about the task.
    start: (profile?: ProfileId) =>
      show(
        source || profile === "conflict-fixer"
          ? {
              ...{ kind: "launch", profile, from },
              source: { kind: "PR", value: pr },
            }
          : { kind: "launch", profile, prNumber: pr.number },
      ),
  };
}

function PullCard({ pr, ...props }: Of<"pull"> & Props) {
  const { data, open, pulls } = useDucky();
  const { see, source, stage } = props;
  const { bound, problem, start } = usePullStart(pr, props);
  const here = bound?.repository.toLowerCase() === repositoryOf(pr.url);
  const merges = !mergeRefusal(pr, below(pr, pulls));
  const comments = see("comments");
  const { run } = props.subject;
  const pushes = here && canFixFeedback(pr);
  const launch = (label: string, profile: ProfileId, icon?: ReactNode) => ({
    ...{ label, icon, disabled: !!problem },
    click: () => start(profile),
  });
  // The first one that applies is the main one, if the owner has something to do.
  const first = !merges && stage.needed;
  const actions = [
    here && pr.ci === "failed" && launch("Fix CI", "ci-fixer"),
    pushes &&
      !!pr.conflicts &&
      !!pr.baseRefName &&
      fixOf(pr, data)?.state !== "fixing" &&
      launch("Fix conflicts", "conflict-fixer", <GitMerge />),
    pushes &&
      (pr.review === "changes" || !!pr.unresolved) &&
      launch("Address feedback", "review-fixer"),
    comments && { label: "See the comments", click: comments },
    { label: "Open it", click: () => open(prEntry(pr)) },
  ]
    .filter((a) => !!a)
    .slice(0, first ? 3 : 2);
  return (
    <>
      <p>
        <b>#{pr.number}</b> {pr.title}
      </p>
      {merges && <MergeNote pr={pr} />}
      {merges && run?.pull?.url.toLowerCase() === pr.url.toLowerCase() && (
        <ProofResult proof={run.proof} see={see("proof")} />
      )}
      <div className="now-buttons">
        <MergeButton pr={pr} source={source} main />
        {actions.map(({ click, label, ...action }, i) => (
          <button
            key={label}
            className={!i && first ? "primary" : "secondary"}
            disabled={"disabled" in action && action.disabled}
            onClick={click}
          >
            {"icon" in action && action.icon}
            {label}
          </button>
        ))}
      </div>
      <Reason projectId={bound?.id}>{problem}</Reason>
      {merges && <FirstScreenshots url={pr.url} />}
    </>
  );
}

// A second agent would do its work twice.
const startsInSplit = "Ducky starts its agent in the split of the whole task.";

// How a new agent starts on this task. Without `start`, `reason` says why it cannot. The
// page of its project has a form of its own.
function useStart({ project, source, subject: { task, view } }: PartProps): {
  start?: () => void;
  reason?: string;
  // The project that the reason is about, if no project is on screen.
  home?: string;
} {
  const { data, projectId, show } = useDucky();
  if (!task) return {};
  if (isPart(task)) return { reason: startsInSplit };
  if (project)
    return {
      start: () => show({ kind: "launch", reuse: false, task, from: source }),
      reason: formProblem(project, data),
    };
  if (projectId)
    return { reason: "Open the task in its project to start an agent." };
  if (isWritten(task.id)) return { reason: startsInProject };
  const entry = taskEntry(task);
  if (taskRepository(task.id) && !projectFor(entry, view))
    return {
      reason: view.projects?.some((p) => inProject(task, p))
        ? "Several projects hold this task. Start an agent from one of them."
        : "Link this repository as a project first.",
    };
  const home = taskCheckout(task, data);
  const holders = data.projects?.filter(
    (p) => p.sourceId === home && inProject(task, p),
  );
  // The checkout answers, but none of its projects lets an agent start.
  if (holders?.length && !holders.some(hasAgents))
    return {
      start: () => show({ kind: "start", entry }),
      ...{ reason: agentsOff, home: holders[0]!.id },
    };
  return {
    start: () => show({ kind: "start", entry }),
    reason: home
      ? sourceProblem(data.sources?.find((s) => s.id === home))
      : placesProblem(entry, data),
  };
}

// Opens the text of a task from outside, which comes back to the task.
function useReadText(task?: Task) {
  const { show } = useDucky();
  return () => {
    if (task)
      show({ kind: "outside", taskId: task.id, source: taskEntry(task) });
  };
}

function StartCard(props: Of<"start"> & Props) {
  const { task } = props.subject;
  const waits = props.state?.kind === "text";
  const readText = useReadText(task);
  const { home, reason, start } = useStart(props);
  return (
    <>
      {task && <BlockedBy task={task} />}
      {start && (
        <div className="now-buttons">
          {waits && (
            <button className="primary" onClick={readText}>
              <ScrollText />
              Read and confirm
            </button>
          )}
          <button
            className={waits ? "secondary" : "primary"}
            disabled={!!reason}
            onClick={start}
          >
            <Play />
            Start
          </button>
          {task && isWritten(task.id) && <WrittenDone id={task.id} />}
          <MarkDone subject={props.subject} />
        </div>
      )}
      <Reason projectId={home}>{reason}</Reason>
    </>
  );
}

// What the owner needs less often. A button that is disabled has its reason in text.
function More({
  open,
  setOpen,
  ...props
}: PartProps & {
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const { show } = useDucky();
  const { change, project, source, stage, subject } = props;
  const { agents, missing, plans, prs, run, task, view } = subject;
  const { reason, start } = useStart(props);
  const refusal = !project
    ? "Open the task in its project to reuse an agent."
    : (reason ??
      reuseProblem(
        view,
        project,
        agents.length || missing.length
          ? "The agents of this task cannot be reused now."
          : plans.length
            ? nobodyYet(plans)
            : "This task has no agent yet.",
        task?.id,
      ));
  if (!task && !run && !prs.length) return null;
  return (
    <details className="more task-more" open={open}>
      <summary
        onClick={(e) => {
          e.preventDefault();
          setOpen(!open);
        }}
      >
        More
      </summary>
      {task && (
        <>
          {stage.now.kind !== "start" && (
            <div>
              <button
                className="secondary"
                disabled={!start || !!reason}
                onClick={start}
              >
                <Plus />
                {plans.length ? "Start another agent" : "New agent"}
              </button>
              <Reason>{reason}</Reason>
            </div>
          )}
          <div>
            <button
              className="secondary"
              disabled={!!refusal}
              onClick={() =>
                show({ kind: "launch", reuse: true, task, from: source })
              }
            >
              <Bot />
              Reuse agent
            </button>
            <Reason>{refusal}</Reason>
          </div>
        </>
      )}
      {task && stage.now.kind !== "completed" && !(run && isLanded(run)) && (
        <div className="empty:hidden">
          <TaskCleanup task={task} />
        </div>
      )}
      {run && <EndRun run={run} change={change} />}
      {/* A workflow that ends on this Mac has its own end. */}
      {task &&
        isWritten(task.id) &&
        !isPart(task) &&
        !task.completed &&
        !run?.local?.stays &&
        stage.now.kind !== "start" && (
          <div>
            <WrittenDone id={task.id} />
            <small>The work leaves the lists. Its agent goes on.</small>
          </div>
        )}
      {stage.now.kind !== "start" && canMark(subject) && (
        <div>
          <MarkDone subject={subject} />
        </div>
      )}
      {prs.map((pr) => (
        <PullReviews key={pr.url} {...props} pr={pr} />
      ))}
    </details>
  );
}

function PullReviews({ pr, ...props }: PartProps & { pr: PR }) {
  const { bound, problem, start } = usePullStart(pr, props);
  if (!bound) return null;
  return (
    <div role="group" aria-label={"Reviews of #" + pr.number}>
      <small>#{pr.number}</small>
      <div className="now-buttons">
        <ReviewButtons
          project={bound}
          pr={pr}
          disabled={!!problem}
          start={start}
        />
      </div>
      <Reason projectId={bound.id}>{problem}</Reason>
    </div>
  );
}
