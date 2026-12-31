import {
  ArrowRight,
  ChevronRight,
  ListChecks,
  RotateCcw,
  SkipForward,
} from "lucide-react";
import { type ReactNode } from "react";
import { chiefOf } from "../../shared/blocked.ts";
import {
  hasStarted,
  isOver,
  nameOf,
  needsOwner,
  stepLabel,
} from "../../shared/roadmaps.ts";
import { conditionOf } from "../../shared/rules.ts";
import {
  type ShownRoadmap,
  type ShownStep,
} from "../../shared/schema/roadmaps.ts";
import { useDucky } from "../lib/ducky.ts";
import { useRoadmapChange } from "../lib/roadmaps.ts";
import { type Subject } from "../../shared/state/stage-subject.ts";
import { nowOfStep } from "../../shared/state/step-row.ts";
import { losers } from "../../shared/state/plans-between.ts";
import {
  earlierSteps,
  namesOf,
  opensLate,
  opensLateNote,
  stacksIn,
  stepOfWork,
  waitingFor,
} from "../../shared/state/steps.ts";
import { offIn, roadmapEntry, taskEntry } from "../../shared/state/work.ts";
import { OutsideLabel } from "./Outside.tsx";
import { ActButton, Reason } from "./ui.tsx";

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
  plan,
  step: { after, chooses, direction, reason, rules, state, taskId, without },
}: {
  plan: ShownRoadmap;
  step: ShownStep;
}) {
  const { data, shown } = useDucky();
  const { projectId } = plan;
  const steps = [...plan.steps, ...earlierSteps(plan, data)];
  const task = [...shown.tasks, ...data.tasks].find((t) => t.id === taskId);
  const waits = !hasStarted(state) && !isOver(state);
  const project = data.projects?.find((p) => p.id === projectId);
  const byLead =
    chooses === "lead" && project && chiefOf(data.bots, project.sourceId);
  return (
    <>
      {task?.outside && (
        <p>
          <OutsideLabel task={task} />
        </p>
      )}
      <Said name="Why">{reason}</Said>
      {direction && <Said name="Direction">{direction}</Said>}
      {without && <Said name="Without a design">{without}</Said>}
      {!isOver(state) &&
        opensLate(after, steps, stacksIn(project?.sourceId, data)) && (
          <p>{opensLateNote}</p>
        )}
      {waits &&
        rules?.map((rule) => (
          <p key={rule.botId}>
            {data.bots?.find((b) => b.id === rule.botId)?.name ??
              "A reviewer that was deleted"}{" "}
            reviews only when {conditionOf(rule)}.
          </p>
        ))}
      {waits && byLead && (
        <p>
          The Chief of Staff can leave out reviewers that the change does not
          need.
        </p>
      )}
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
  const { off: busy } = useRoadmapChange(plan.id);
  const off = offIn(plan.projectId, data);
  const ask = (type: "retry" | "leave") =>
    show({ kind: "roadmapChange", id: plan.id, change: { type, launchId } });
  return (
    <>
      <ActButton
        className="secondary"
        disabled={!!off}
        title={off ?? busy}
        off={busy}
        aria-label={"Try again: " + title}
        onClick={() => ask("retry")}
      >
        <RotateCcw />
        Try again
      </ActButton>
      <LeaveOut off={busy} title={title} ask={() => ask("leave")} />
    </>
  );
}

const LeaveOut = ({
  off,
  title,
  ask,
}: {
  off?: string;
  title: string;
  ask: () => void;
}) => (
  <ActButton
    className="secondary"
    {...{ off, title: off }}
    aria-label={"Leave out: " + title}
    onClick={ask}
  >
    <SkipForward />
    Leave out
  </ActButton>
);

// For a step whose wait for another plan can no longer end.
export function GoOnOrLeave({
  plan: { id },
  step: { launchId, title },
}: {
  plan: ShownRoadmap;
  step: ShownStep;
}) {
  const { show } = useDucky();
  const { act, off } = useRoadmapChange(id);
  return (
    <>
      <ActButton
        className="secondary"
        {...{ off, title: off }}
        aria-label={"Go on without it: " + title}
        onClick={() => act({ type: "without", id, launchId })}
      >
        <ArrowRight />
        Go on without it
      </ActButton>
      <LeaveOut
        off={off}
        title={title}
        ask={() =>
          show({
            kind: "roadmapChange",
            id,
            change: { type: "leave", launchId },
          })
        }
      />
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
  const isLost = state.kind === "stopped" && !!state.lost;
  // The same row for a step of this plan and for one of another plan.
  const others = [
    ...next.map((other) => ({ step: other, plan })),
    ...losers(plan, data, step.key),
  ];
  return (
    <div className="plan-step">
      <p>
        Step {number} of {plan.steps.length}
        {plan.name && ` in the plan “${plan.name}”`}
      </p>
      <StepReasons plan={plan} step={step} />
      {state.kind === "waiting" && <p>{now.text}</p>}
      {now.why && <p className={now.tone}>{now.why}</p>}
      {others.length > 0 ? (
        <section>
          <h3>Waiting for this step</h3>
          {others.map(({ step: other, plan: from }) => {
            const task = tasks.find((t) => t.id === other.taskId);
            const at = from.steps.findIndex((s) => s.key === other.key) + 1;
            const said = (
              <>
                <b>
                  Step {at}
                  {from !== plan && ` of “${nameOf(from)}”`} · {other.title}
                </b>
                <span>{stepLabel(other, pulls).label}</span>
              </>
            );
            return task ? (
              <button
                key={other.launchId}
                className="row relation"
                onClick={() => open(taskEntry(task))}
              >
                {said}
                <ChevronRight />
              </button>
            ) : (
              <div key={other.launchId} className="row relation">
                {said}
              </div>
            );
          })}
        </section>
      ) : (
        !isOver(state) && <p>No step waits for it.</p>
      )}
      <div className="now-buttons">
        {stuck &&
          (isLost ? (
            <GoOnOrLeave plan={plan} step={step} />
          ) : (
            <RetryOrLeave plan={plan} step={step} />
          ))}
        <button
          className="secondary"
          onClick={() => open(roadmapEntry(plan))}
          aria-label="Open the plan of this task"
        >
          <ListChecks />
          Open the plan
        </button>
      </div>
      {stuck && !isLost && (
        <Reason projectId={plan.projectId}>
          {offIn(plan.projectId, data)}
        </Reason>
      )}
    </div>
  );
}
