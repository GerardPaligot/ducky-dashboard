import { Dialog } from "@base-ui/react/dialog";
import {
  Circle,
  CircleCheck,
  CircleDot,
  CircleMinus,
  CirclePause,
  CircleX,
  ListChecks,
  Play,
  Square,
  X,
} from "lucide-react";
import { noRoom } from "../../shared/plans.ts";
import { conflictLimit } from "../../shared/schema/launch.ts";
import {
  author,
  type ShownRun,
  type StepId,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import {
  authorName,
  canResume,
  canStop,
  needsLook,
  runLabel,
  stepNames,
  stepState,
} from "../../shared/workflows.ts";
import { useDucky } from "../lib/ducky.ts";
import { projectHash } from "../lib/navigation.ts";
import { projectFor, runEntry, runOf } from "../lib/work.ts";
import { useWorkflowChange } from "../lib/workflows.ts";
import { BotTag } from "./BotTag.tsx";
import { Status } from "./ui.tsx";

const states = {
  done: { icon: CircleCheck, tone: "passed", label: "Done" },
  now: { icon: CircleDot, tone: "running", label: "Now" },
  next: { icon: Circle, tone: "idle", label: "Next" },
  skipped: { icon: CircleMinus, tone: "idle", label: "Not needed" },
  stopped: { icon: CirclePause, tone: "waiting", label: "Stopped here" },
};

// Several reviewers work at once, so each one has its own state.
const reviews = {
  waiting: { ...states.next, label: "Waiting to start" },
  working: { ...states.now, label: "Working" },
  done: { ...states.done, label: "Finished" },
  failed: { icon: CircleX, tone: "failed", label: "Failed" },
  unsure: { icon: CirclePause, tone: "waiting", label: "Check its agent" },
};

function stateOf(run: ShownRun, { id, review }: ShownRun["steps"][number]) {
  const { state } = run;
  const became = stepState(run, id);
  if (review && ["now", "stopped"].includes(became)) {
    if (review !== "waiting") return reviews[review];
    if (state.kind === "waiting")
      return state.note === noRoom
        ? { ...reviews.waiting, label: "Waiting for room" }
        : reviews.waiting;
  }
  return state.kind === "stopped" && (became === "next" || review === "waiting")
    ? { ...states.next, label: "Not started" }
    : states[became];
}

// Where the owner can do by hand what the workflow did not do.
const byHand: Record<StepId, string> = {
  code: "You can start another agent on this task.",
  open: "You can still choose Open PR on its agent.",
  review:
    "You can still choose Review PR on its pull request, or send the findings that are already there.",
  fix: "You can still send the findings, or choose Address feedback on its pull request.",
  conflicts: "You can still choose Fix conflicts on its pull request.",
};

// The stop on screen, so that an old page cannot resume a later one.
const resumeOf = ({ id, state }: ShownRun): WorkflowRequest => ({
  ...{ type: "resume", id },
  at: state.kind === "stopped" ? state.at : undefined,
});

// Who does a step. A bot that was deleted keeps its name.
export function StepBot({ by }: { by?: string }) {
  const { data } = useDucky();
  if (by === "you") return "You";
  if (by === author) return authorName;
  if (!by) return "An agent without a bot";
  const bot = data.bots?.find((b) => b.id === by);
  return bot ? <BotTag bot={bot} /> : "A bot that was deleted";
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
              <StepBot by={conflicts.by} />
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

function Run({ run }: { run: ShownRun }) {
  const { state } = run;
  const change = useWorkflowChange();
  const { tone, label, detail } = runLabel(run);
  return (
    <section className="task-workflow" aria-label="Workflow">
      <h3>Workflow</h3>
      <Status tone={tone}>{label}</Status>
      {detail && (
        <p className={state.kind === "ready" ? undefined : tone}>{detail}</p>
      )}
      <ol>
        {run.steps.map((step) => {
          const { id, by, requestId } = step;
          const { icon: Icon, tone, label } = stateOf(run, step);
          return (
            <li key={requestId ?? id}>
              <Icon className={tone} aria-hidden />
              <span>
                <b>{stepNames[id]}</b>
                <small>
                  <StepBot by={by} />
                </small>
              </span>
              <span className={tone}>{label}</span>
            </li>
          );
        })}
      </ol>
      <Solver run={run} />
      {state.kind === "stopped" && <p>{byHand[state.step]}</p>}
      {canResume(run) && (
        <>
          <button
            className="primary"
            disabled={change.busy}
            onClick={() => change.act(resumeOf(run))}
          >
            <Play />
            Resume
          </button>
          <small>
            It continues from this step, with the bots and prompts that you
            approved. A step that already started does not start again.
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
          <small>
            {state.kind === "ready"
              ? "Then no bot fixes its conflicts any more."
              : "No other step starts. An agent that is working goes on."}
          </small>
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
              It leaves Needs attention. Ducky still watches for conflicts.
            </small>
          )}
        </>
      )}
      {change.error && (
        <p role="alert" className="failed">
          {change.error.message}
        </p>
      )}
    </section>
  );
}

// The steps of the workflow of a task, and where it is.
export function TaskWorkflow({ taskId }: { taskId: string }) {
  // Only the overview has the latest state.
  const { data } = useDucky();
  const run = runOf(taskId, data);
  return run ? <Run key={run.id} run={run} /> : null;
}

// Stands in for a task that the page on screen does not list.
export function RunDetails({ run }: { run: ShownRun }) {
  const { data } = useDucky();
  const project = projectFor(runEntry(run), data);
  return (
    <>
      <p className="label">Workflow</p>
      <Dialog.Title>{run.title}</Dialog.Title>
      {project ? (
        <button
          className="secondary"
          onClick={() => {
            location.hash = projectHash(project.id, run.taskId);
          }}
        >
          <ListChecks />
          Open its task in {project.name}
        </button>
      ) : (
        <p className="muted">Its project is unavailable.</p>
      )}
      <Run run={run} />
    </>
  );
}

// For a list, where the workflow is one line.
export function RunActions({ run }: { run: ShownRun }) {
  const { act, busy } = useWorkflowChange({ notice: true });
  if (!needsLook(run)) return null;
  return (
    <div className="run-actions">
      {canResume(run) && (
        <button
          className="secondary"
          aria-label={"Resume " + run.title}
          disabled={busy}
          onClick={() => act(resumeOf(run))}
        >
          <Play />
          Resume
        </button>
      )}
      <button
        className="secondary"
        aria-label={"Dismiss " + run.title}
        disabled={busy}
        onClick={() => act({ type: "dismiss", id: run.id })}
      >
        <X />
        Dismiss
      </button>
    </div>
  );
}
