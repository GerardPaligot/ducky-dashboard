import { ListChecks, RotateCcw, SkipForward } from "lucide-react";
import { type ReactNode } from "react";
import { hasStarted, isOver, needsOwner } from "../../shared/roadmaps.ts";
import { conditionOf } from "../../shared/rules.ts";
import {
  type ShownRoadmap,
  type ShownStep,
} from "../../shared/schema/roadmaps.ts";
import { useDucky } from "../lib/ducky.ts";
import { useRoadmapChange } from "../lib/roadmaps.ts";
import { type Subject } from "../lib/stage-subject.ts";
import { nowOfStep } from "../lib/step-row.ts";
import { namesOf, stepOfWork, waitingFor } from "../lib/steps.ts";
import { offIn, roadmapEntry, taskEntry } from "../lib/work.ts";
import { Reason } from "./ui.tsx";

// The parts of a step that the plan and the panel of its task share.

// The text that the owner gave or that the lead wrote, with what it is.
export const Said = ({
  name,
  children,
}: {
  name: string;
  children: ReactNode;
}) => (
  <p className="said">
    <small>{name}</small> {children}
  </p>
);

// Why a step is in the plan, and what its agent is told.
export function StepReasons({
  step: { direction, reason, rules, state, without },
}: {
  step: ShownStep;
}) {
  const { data } = useDucky();
  const waits = !hasStarted(state) && !isOver(state);
  return (
    <>
      <Said name="Why">{reason}</Said>
      {direction && <Said name="Direction">{direction}</Said>}
      {without && <Said name="Without a design">{without}</Said>}
      {waits &&
        rules?.map((rule) => (
          <p key={rule.botId}>
            {data.bots?.find((b) => b.id === rule.botId)?.name ??
              "A reviewer that was deleted"}{" "}
            reviews only when {conditionOf(rule)}.
          </p>
        ))}
    </>
  );
}

// For a step that needs the owner, in a plan that runs.
export function RetryOrLeave({
  plan,
  step: { launchId, title },
}: {
  plan: ShownRoadmap;
  step: ShownStep;
}) {
  const { data, show } = useDucky();
  const { busy } = useRoadmapChange();
  const off = offIn(plan.projectId, data);
  const ask = (type: "retry" | "leave") =>
    show({ kind: "roadmapChange", id: plan.id, change: { type, launchId } });
  return (
    <>
      <button
        className="secondary"
        disabled={!!off}
        title={off}
        aria-disabled={busy || !!off}
        aria-label={"Try again: " + title}
        onClick={() => ask("retry")}
      >
        <RotateCcw />
        Try again
      </button>
      <button
        className="secondary"
        aria-disabled={busy}
        aria-label={"Leave out: " + title}
        onClick={() => ask("leave")}
      >
        <SkipForward />
        Leave out
      </button>
    </>
  );
}

// The line Plan of a task: its step, with everything that the row of the plan leaves out.
export function PlanStep({ subject }: { subject: Subject }) {
  const { data, open, pulls, shown } = useDucky();
  const { run, taskId } = subject;
  const found = stepOfWork({ taskId, workId: run?.id }, data);
  if (!found) return null;
  const { number, plan, step } = found;
  const { state } = step;
  const names = namesOf(plan.steps);
  // The numbers of the other steps are not on this screen, so their titles are there too.
  const named = (key: string) => {
    const other = plan.steps.find((s) => s.key === key);
    return names(key) + (other ? ` (“${other.title}”)` : "");
  };
  const now = nowOfStep(step, plan, named, data, pulls);
  const next = waitingFor(step.key, plan);
  const tasks = [...shown.tasks, ...data.tasks];
  const stuck = plan.state.kind === "running" && needsOwner(state);
  return (
    <div className="plan-step">
      <p>
        Step {number} of {plan.steps.length}
      </p>
      <StepReasons step={step} />
      {state.kind === "waiting" && <Said name="Waits for">{now.text}</Said>}
      {now.why && <p className={now.tone}>{now.why}</p>}
      {next.length > 0 ? (
        <>
          <p id="after-step">
            {next.length === 1
              ? "1 step waits for it:"
              : `${next.length} steps wait for it:`}
          </p>
          <ul aria-labelledby="after-step">
            {next.map(({ key, taskId, title }) => {
              const task = tasks.find((t) => t.id === taskId);
              const text = `Step ${plan.steps.findIndex((s) => s.key === key) + 1} · ${title}`;
              return (
                <li key={key}>
                  {task ? (
                    <button
                      className="textbtn"
                      onClick={() => open(taskEntry(task))}
                    >
                      {text}
                    </button>
                  ) : (
                    text
                  )}
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        !isOver(state) && <p>No step waits for it.</p>
      )}
      <div className="now-buttons">
        {stuck && <RetryOrLeave plan={plan} step={step} />}
        <button
          className="secondary"
          onClick={() => open(roadmapEntry(plan))}
          aria-label="Open the plan of this task"
        >
          <ListChecks />
          Open the plan
        </button>
      </div>
      {stuck && (
        <Reason projectId={plan.projectId}>
          {offIn(plan.projectId, data)}
        </Reason>
      )}
    </div>
  );
}
