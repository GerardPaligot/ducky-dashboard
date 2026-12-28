import { Dialog } from "@base-ui/react/dialog";
import {
  ArrowUpRight,
  Check,
  Circle,
  CircleCheck,
  CircleDot,
  CircleMinus,
  CirclePause,
  CircleX,
  Folders,
  ListChecks,
  Play,
  Square,
  X,
} from "lucide-react";
import { useRef, type ComponentProps } from "react";
import { recommendationOf } from "../../shared/asking.ts";
import { askingBlock, placeOf } from "../../shared/blocked.ts";
import { lastCheck, toTryOf } from "../../shared/final.ts";
import { pausedNote } from "../../shared/plans.ts";
import { progressOf } from "../../shared/progress.ts";
import { conflictLimit } from "../../shared/schema/launch.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import {
  author,
  type ShownRun,
  type StepId,
} from "../../shared/schema/workflows.ts";
import {
  agentsOf,
  authorName,
  canResume,
  canReview,
  canStop,
  conflictsNote,
  needsLook,
  opensItself,
  finalAnswer,
  mergerOf,
  runLabel,
  stepNames,
  startsNext,
  stepState,
} from "../../shared/workflows.ts";
import { useDucky } from "../lib/ducky.ts";
import { pageHash, projectHash } from "../lib/navigation.ts";
import { projectFor, runEntry, runOf, type Entry } from "../lib/work.ts";
import { resumeOf, useWorkflowChange } from "../lib/workflows.ts";
import { BlockedAgents, OwnAnswer } from "./BlockedAgents.tsx";
import { BotTag } from "./BotTag.tsx";
import { Decision, Decisions, FinalChecks, ToTry } from "./FinalChecks.tsx";
import { LimitLink } from "./Limits.tsx";
import { LocalFindings, OtherCommits, Unanswered } from "./LocalFindings.tsx";
import { MergeButton } from "./Merge.tsx";
import { GoesOn } from "./Quotas.tsx";
import { FirstScreenshots } from "./Screenshots.tsx";
import { Status } from "./ui.tsx";
import { NotShared, worktreeName } from "./WorktreeName.tsx";

const states = {
  done: { icon: CircleCheck, tone: "passed", label: "Done" },
  now: { icon: CircleDot, tone: "running", label: "Now" },
  next: { icon: Circle, tone: "idle", label: "Next" },
  skipped: { icon: CircleMinus, tone: "idle", label: "Not needed" },
  stopped: { icon: CirclePause, tone: "waiting", label: "Stopped here" },
};

// Its agent ended with something that only the owner can take care of.
const needsYou = { ...states.stopped, label: "Needs you" };

// Several reviewers work at once, so each one has its own state.
const reviews = {
  waiting: { ...states.next, label: "Waiting to start" },
  working: { ...states.now, label: "Working" },
  done: { ...states.done, label: "Finished" },
  failed: { icon: CircleX, tone: "failed", label: "Failed" },
  unsure: { icon: CirclePause, tone: "waiting", label: "Check its agent" },
  skipped: states.skipped,
};

function stateOf(run: ShownRun, { id, review }: ShownRun["steps"][number]) {
  const { state } = run;
  if (id === "final" && mergerOf(run)) return states.done;
  if (id === "final" && finalAnswer(run)?.kind === "asks")
    return { ...states.stopped, label: "Asks you" };
  const block = askingBlock(run)?.block;
  if (block && placeOf(block, !!run.local) === id)
    return { ...states.stopped, label: "Asks you" };
  // Whatever became of the task.
  if (review === "skipped") return reviews.skipped;
  const became = stepState(run, id);
  if (review && ["now", "stopped"].includes(became)) {
    if (review !== "waiting") return reviews[review];
    if (state.kind === "waiting")
      return state.queue?.account
        ? { ...reviews.waiting, label: "Waiting for the account" }
        : ["mac", "project"].includes(state.queue?.by ?? "")
          ? { ...reviews.waiting, label: "Waiting for room" }
          : reviews.waiting;
  }
  // A review in Ducky waits for the owner at this step.
  if (run.local && became === "now" && state.kind === "waiting" && state.you)
    return needsYou;
  return state.kind === "stopped" && (became === "next" || review === "waiting")
    ? { ...states.next, label: "Not started" }
    : states[became];
}

// Where the owner can do by hand what the workflow did not do.
const byHand: Record<StepId, string> = {
  code: "You can start another agent on this task.",
  commit: "You can still choose Open PR on its agent.",
  open: "You can still choose Open PR on its agent.",
  review:
    "You can still choose Review PR on its pull request, or send the findings that are already there.",
  fix: "You can still send the findings, or choose Address feedback on its pull request.",
  final: "You can still look at its pull request, and merge it yourself.",
  conflicts: "You can still choose Fix conflicts on its pull request.",
};

// Without a pull request, the owner can only open it. The findings stay on the task.
const byHandHere =
  "You can still choose Open PR on its agent. The findings stay below.";

function byHandOn({ lessons, local, pull, repair, state }: ShownRun) {
  if (state.kind !== "stopped") return;
  const { step } = state;
  if (repair && step === "code")
    return "You can start another repair on the page of its project.";
  if (lessons && step === "code")
    return "You can show the proposals again in the Workflow tab of its project.";
  if (local && (step === "review" || step === "fix"))
    return pull ? "You can still look at its pull request." : byHandHere;
  return byHand[step];
}

// Who does a step. A bot that was deleted keeps its name.
export function StepBot({ by, use }: { by?: string; use?: ProfileId }) {
  const { data } = useDucky();
  if (by === "you") return "You";
  if (by === author) return authorName;
  if (!by) return "An agent without a bot";
  const bot = data.bots?.find((b) => b.id === by);
  return bot ? <BotTag bot={bot} use={use} /> : "A bot that was deleted";
}

// Where a reviewer works, once it started.
function Place({
  requestId,
  inDucky,
}: {
  requestId?: string;
  inDucky: boolean;
}) {
  const { data } = useDucky();
  const launch = data.assignments?.find((a) => a.requestId === requestId);
  if (!launch) return null;
  return (
    <>
      <small>{worktreeName(!!launch.worktreeId, inDucky)}</small>
      {launch.apart && <NotShared reason={launch.apart} inDucky={inDucky} />}
    </>
  );
}

// When a bot solves the conflicts, and how many times it already did. It is not a
// step, because it can happen at any time.
function Solver({ run }: { run: ShownRun }) {
  const { conflicts, dismissed, state } = run;
  if (!conflicts) return null;
  const here = "step" in state && state.step === "conflicts";
  const times = conflicts.requestIds.length;
  const { icon: Icon, tone } = here
    ? states[state.kind === "stopped" ? "stopped" : "now"]
    : states.next;
  return (
    <>
      <h4 className="any-time">If it gets conflicts</h4>
      <ul aria-label="If it gets conflicts">
        <li>
          <Icon className={tone} aria-hidden />
          <span>
            <b>{stepNames.conflicts}</b>
            <small>
              <StepBot by={conflicts.by} use="conflict-fixer" />
            </small>
            <small>
              {times
                ? `Started ${times} of at most ${conflictLimit} times`
                : `Not started yet, at most ${conflictLimit} times`}
            </small>
          </span>
          <span className={tone}>
            {here
              ? state.kind === "stopped"
                ? states.stopped.label
                : states.now.label
              : dismissed || state.kind === "stopped"
                ? "Off"
                : "Watching"}
          </span>
        </li>
      </ul>
    </>
  );
}

// Resumes a workflow, or asks first when a step may run twice.
function ResumeButton({
  run,
  source,
  change: { act, busy },
  ...button
}: {
  run: ShownRun;
  // The panel to return to.
  source?: Entry;
  change: ReturnType<typeof useWorkflowChange>;
} & Pick<ComponentProps<"button">, "aria-label" | "className">) {
  const { show } = useDucky();
  return (
    <button
      {...button}
      disabled={busy}
      onClick={() =>
        run.unsure?.length
          ? show({ kind: "resume", run, source })
          : act(resumeOf(run))
      }
    >
      <Play />
      Resume
    </button>
  );
}

// What a workflow does not do any more once the owner stops it.
function stopNote({ conflicts, state, steps }: ShownRun) {
  const final = steps.some((s) => s.id === "final");
  if (state.kind !== "ready")
    return `No other step starts${final ? ", and Ducky does not merge it" : ""}. An agent that is working goes on.`;
  const rest = [
    ...(conflicts ? ["no bot fixes its conflicts any more"] : []),
    ...(final ? ["no other final check starts"] : []),
  ];
  return `Then ${rest.join(", and ")}.`;
}

function Run({ run, source }: { run: ShownRun; source?: Entry }) {
  const { state } = run;
  const { data } = useDucky();
  const section = useRef<HTMLElement>(null);
  // The button that was used can go away.
  const change = useWorkflowChange({ done: () => section.current?.focus() });
  const { tone, label, detail } = runLabel(run);
  const error = change.error && (
    <p role="alert" className="failed">
      {change.error.message}
    </p>
  );
  // The end of the section can be far from the text that was not sent.
  const atDecision = change.failed === "reply" || change.failed === "recheck";
  const paused =
    !!data.plans?.paused && (detail === pausedNote || !!startsNext(run));
  const conflicts = conflictsNote(run, data);
  const { local } = run;
  const nameOf = (id?: string) => data.bots?.find((b) => b.id === id)?.name;
  const asksYou = (step: ShownRun["steps"][number]) => {
    const ids = agentsOf({ steps: [step] }, data.assignments);
    return data.agents.some(
      (a) => ids.has(a.id) && progressOf(a).kind === "needs-you",
    );
  };
  return (
    <section
      className="task-workflow"
      aria-label="Workflow"
      tabIndex={-1}
      ref={section}
    >
      <h3>Workflow</h3>
      <Status tone={tone}>{label}</Status>
      {detail && !(paused && detail === pausedNote) && (
        <p className={tone === "passed" ? undefined : tone}>
          {detail}{" "}
          {state.kind === "waiting" && (
            <>
              <GoesOn queue={state.queue} />
              <LimitLink queue={state.queue} projectId={run.projectId} />
            </>
          )}
        </p>
      )}
      {paused && (
        <p className="waiting">
          Planned starts are paused in <a href={pageHash("Agents")}>Agents</a>,
          so the next step does not start by itself.
        </p>
      )}
      {conflicts && (
        <p className={conflicts.you ? "waiting" : undefined}>
          {conflicts.text}
        </p>
      )}
      {/* It is in no list any more once it is merged. */}
      {mergerOf(run) && run.pull && (
        <a
          className="merged-link"
          href={run.pull.url}
          target="_blank"
          rel="noreferrer"
        >
          Open #{run.pull.number} <ArrowUpRight />
        </a>
      )}
      {/* It is ready to merge. */}
      {!mergerOf(run) && run.pull && finalAnswer(run)?.kind === "merge" && (
        <FirstScreenshots url={run.pull.url} />
      )}
      <ToTry run={run} change={change} />
      <Decision key={run.id} run={run} source={source} change={change} />
      {atDecision && error}
      {mergerOf(run) && <Decisions check={lastCheck(run)} />}
      <OwnAnswer run={run} change={change} />
      {local && <Unanswered run={{ ...run, local }} change={change} />}
      {local && <OtherCommits run={{ ...run, local }} change={change} />}
      <ol>
        {run.steps.map((step) => {
          const { id, by, reason, requestId, review, use } = step;
          const {
            icon: Icon,
            tone,
            label,
          } = asksYou(step) ? needsYou : stateOf(run, step);
          return (
            <li key={requestId ?? id}>
              <Icon className={tone} aria-hidden />
              <span>
                <b>{stepNames[id]}</b>
                <small>
                  {/* The agent of a repair or of the rules opens it. */}
                  <StepBot
                    by={opensItself(run) && id === "open" ? author : by}
                    use={use}
                  />
                </small>
                {review && <Place requestId={requestId} inDucky={!!local} />}
                {reason && <small>Skipped: {reason}</small>}
                {reason && requestId && canReview(run) && (
                  <button
                    className="secondary"
                    aria-label={
                      "Start it anyway: " + (nameOf(by) ?? "reviewer")
                    }
                    disabled={change.busy}
                    onClick={() =>
                      change.act({ type: "review", id: run.id, requestId })
                    }
                  >
                    <Play />
                    Start it anyway
                  </button>
                )}
                {id === "final" && run.byYou && (
                  <small>You merge this one yourself.</small>
                )}
              </span>
              <span className={tone}>{label}</span>
              {id === "final" && <FinalChecks run={run} />}
            </li>
          );
        })}
      </ol>
      {local && <LocalFindings run={{ ...run, local }} change={change} />}
      <BlockedAgents run={run} />
      <Solver run={run} />
      {state.kind === "stopped" && !mergerOf(run) && <p>{byHandOn(run)}</p>}
      {canResume(run) && (
        <>
          <ResumeButton
            className="primary"
            run={run}
            source={source}
            change={change}
          />
          <small>
            It continues from this step, with the bots and prompts that you
            approved.{" "}
            {run.unsure?.length
              ? "Ducky first names what may run twice, and where to check."
              : "A step that already started does not start again."}
          </small>
        </>
      )}
      {canStop(run) && (
        <>
          <button
            className="secondary"
            disabled={change.busy}
            onClick={() => change.act({ type: "stop", id: run.id })}
          >
            <Square />
            Stop the workflow
          </button>
          <small>{stopNote(run)}</small>
        </>
      )}
      {needsLook(run) && (
        <>
          <button
            className="secondary"
            disabled={change.busy}
            onClick={() => change.act({ type: "dismiss", id: run.id })}
          >
            <X />
            Dismiss
          </button>
          {canStop(run) && (
            <small>
              It leaves Needs attention. Ducky still watches for{" "}
              {[
                ...(run.conflicts ? ["conflicts"] : []),
                ...(run.steps.some((s) => s.id === "final")
                  ? ["new commits"]
                  : []),
              ].join(" and ")}
              .
            </small>
          )}
        </>
      )}
      {!atDecision && error}
    </section>
  );
}

// The steps of the workflow of a task, and where it is.
export function TaskWorkflow({
  taskId,
  source,
}: {
  taskId: string;
  // The dialog that shows it. A task with an address needs none.
  source?: Entry;
}) {
  // Only the overview has the latest state.
  const { data } = useDucky();
  const run = runOf(taskId, data);
  return run ? <Run key={run.id} run={run} source={source} /> : null;
}

// Stands in for a task that the page on screen does not list, and shows work that has no task.
export function RunDetails({ run }: { run: ShownRun }) {
  const { data, go } = useDucky();
  const project = projectFor(runEntry(run), data);
  return (
    <>
      <p className="label">Workflow</p>
      <Dialog.Title>{run.title}</Dialog.Title>
      {project ? (
        run.taskId ? (
          <button
            className="secondary"
            onClick={() => {
              location.hash = projectHash(project.id, { taskId: run.taskId });
            }}
          >
            <ListChecks />
            Open its task in {project.name}
          </button>
        ) : (
          <button
            className="secondary"
            onClick={() => go("Projects", project.id)}
          >
            <Folders />
            Open {project.name}
          </button>
        )
      ) : (
        <p className="muted">Its project is unavailable.</p>
      )}
      <Run run={run} source={runEntry(run)} />
    </>
  );
}

// For a list, where the workflow is one line.
export function RunActions({ run }: { run: ShownRun }) {
  const { pulls } = useDucky();
  const change = useWorkflowChange({ notice: true });
  if (toTryOf(run))
    return (
      <div className="run-actions">
        <button
          className="secondary"
          aria-label={"Mark as done: " + run.title}
          disabled={change.busy}
          onClick={() =>
            change.act({
              ...{ type: "tried", id: run.id },
              check: lastCheck(run)!.requestId,
            })
          }
        >
          <Check />
          Mark as done
        </button>
      </div>
    );
  if (!needsLook(run)) return null;
  const url = finalAnswer(run) && run.pull?.url.toLowerCase();
  const pr = url && pulls.find((p) => p.url.toLowerCase() === url);
  return (
    <div className="run-actions">
      {pr && (
        <MergeButton pr={pr} main={recommendationOf(run)?.do === "merge"} />
      )}
      {canResume(run) && (
        <ResumeButton
          className="secondary"
          aria-label={"Resume " + run.title}
          run={run}
          change={change}
        />
      )}
      <button
        className="secondary"
        aria-label={"Dismiss " + run.title}
        disabled={change.busy}
        onClick={() => change.act({ type: "dismiss", id: run.id })}
      >
        <X />
        Dismiss
      </button>
    </div>
  );
}
