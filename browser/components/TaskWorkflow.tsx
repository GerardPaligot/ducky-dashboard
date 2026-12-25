import { Dialog } from "@base-ui/react/dialog";
import {
  Circle,
  CircleCheck,
  CircleDot,
  CircleMinus,
  CirclePause,
  ListChecks,
  Square,
  X,
} from "lucide-react";
import {
  author,
  type ShownRun,
  type StepId,
} from "../../shared/schema/workflows.ts";
import {
  authorName,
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

// Where the owner can do by hand what the workflow did not do.
const byHand: Record<StepId, string> = {
  code: "You can start another agent on this task.",
  open: "You can still choose Open PR on its agent.",
  review: "You can still choose Review PR on its pull request.",
  fix: "You can still send the findings, or choose Address feedback on its pull request.",
};

// Who does a step. A bot that was deleted keeps its name.
export function StepBot({ by }: { by?: string }) {
  const { data } = useDucky();
  if (by === "you") return "You";
  if (by === author) return authorName;
  if (!by) return "An agent without a bot";
  const bot = data.bots?.find((b) => b.id === by);
  return bot ? <BotTag bot={bot} /> : "A bot that was deleted";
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
        {run.steps.map(({ id, by }) => {
          const became = stepState(run, id);
          const { icon: Icon, tone, label } = states[became];
          return (
            <li key={id}>
              <Icon className={tone} aria-hidden />
              <span>
                <b>{stepNames[id]}</b>
                <small>
                  <StepBot by={by} />
                </small>
              </span>
              <span className={tone}>
                {became === "next" && state.kind === "stopped"
                  ? "Not started"
                  : label}
              </span>
            </li>
          );
        })}
      </ol>
      {state.kind === "stopped" && <p>{byHand[state.step]}</p>}
      {state.kind === "waiting" ? (
        <>
          <button
            className="secondary"
            disabled={change.busy}
            onClick={() => change.act({ type: "stop", id: run.id })}
          >
            <Square />
            Stop the workflow
          </button>
          <small>No other step starts. An agent that is working goes on.</small>
        </>
      ) : (
        !run.dismissed && (
          <button
            className="secondary"
            disabled={change.busy}
            onClick={() => change.act({ type: "dismiss", id: run.id })}
          >
            <X />
            Dismiss
          </button>
        )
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
export function DismissRun({ run }: { run: ShownRun }) {
  const { act, busy } = useWorkflowChange({ notice: true });
  return (
    <button
      className="secondary dismiss-run"
      aria-label={"Dismiss " + run.title}
      disabled={busy}
      onClick={() => act({ type: "dismiss", id: run.id })}
    >
      <X />
      Dismiss
    </button>
  );
}
