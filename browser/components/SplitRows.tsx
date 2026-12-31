import { Layers, RotateCcw, SkipForward } from "lucide-react";
import { type ShownPart, type ShownSplit } from "../../shared/schema/splits.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { partOfTask } from "../../shared/splits.ts";
import { useDucky } from "../lib/ducky.ts";
import { type LineId } from "../../shared/state/stage-line.ts";
import { workersOf } from "../../shared/state/planned.ts";
import { useSplitChange } from "../lib/split-clicks.ts";
import {
  asPlan,
  numberIn,
  partNames,
  splitEntry,
} from "../../shared/state/splits.ts";
import {
  actionOfStep,
  agentsOfStep,
  entryOfStep,
  nextOfStep,
  nowOfStep,
  pullsOfStep,
} from "../../shared/state/step-row.ts";
import { scaleOf } from "../../shared/state/step-time.ts";
import { offIn, taskEntry, type Entry } from "../../shared/state/work.ts";
import { MergeButton } from "./Merge.tsx";
import { PlanProgress } from "./PlanProgress.tsx";
import { GoesOn } from "./Quotas.tsx";
import { LimitLink } from "./Limits.tsx";
import { PartEditor, PartText } from "./SplitEditor.tsx";
import { RowTime } from "./StepTime.tsx";
import { TaskAgents } from "./TaskAgents.tsx";
import { TaskPulls, TaskRow } from "./TaskRow.tsx";
import { ActButton, Reason } from "./ui.tsx";

type Props = {
  split: ShownSplit;
  // The panel that a dialog returns to. A task with an address needs none.
  source?: Entry;
};

// The sub tasks of a split that the owner approved, each as the step of a plan.
export function SplitRows({ split, source }: Props) {
  const { data } = useDucky();
  const scale = scaleOf(
    split.parts.map(({ taskId }) => ({ taskId })),
    data,
  );
  return (
    <div className="split-rows">
      <PlanProgress plan={asPlan(split)} />
      <ol>
        {split.parts.map((part) => (
          <PartRow key={part.key} {...{ part, scale, source, split }} />
        ))}
      </ol>
    </div>
  );
}

function PartRow({
  part,
  scale,
  source,
  split,
}: Props & { part: ShownPart; scale: number }) {
  const { data, open, pulls, shown } = useDucky();
  const { key, state, taskId, title } = part;
  const plan = asPlan(split);
  const step = plan.steps.find((s) => s.key === key)!;
  const task = [...shown.tasks, ...data.tasks].find((t) => t.id === taskId);
  const entry = entryOfStep(step, task ? [task] : [], data);
  const agents = agentsOfStep(step, workersOf(shown).get(taskId) ?? [], data);
  const { text, tone, why } = nowOfStep(
    ...([step, plan, partNames(split), data, pulls] as const),
  );
  const action = actionOfStep(step, plan, data, pulls);
  const at = numberIn(split, key);
  const see = (to?: Entry, line?: LineId) => to && (() => open(to, line));
  const queue = state.kind === "waiting" ? state.queue : undefined;
  const answer = (label: string, to?: Entry, line?: LineId) =>
    to && (
      <button
        className="secondary"
        aria-label={`${label}: ${title}`}
        onClick={see(to, line)}
      >
        {label}
      </button>
    );
  return (
    <li>
      <TaskRow
        lead={
          <span className="step-number" aria-hidden>
            {at || "–"}
          </span>
        }
        title={
          <>
            {at > 0 && <span className="sr-only">Sub task {at}. </span>}
            {title}
          </>
        }
        id={taskId}
        open={see(entry)}
        agents={
          <TaskAgents
            task={{ id: taskId, title }}
            agents={agents}
            see={entry && ((line) => open(entry, line))}
            step={{
              projectId: split.projectId,
              next: nextOfStep(step, plan, agents, data),
            }}
          />
        }
        pulls={<TaskPulls {...pullsOfStep(step, shown, pulls)} />}
        actions={
          action?.kind === "merge" ? (
            <MergeButton pr={action.pr} source={source} />
          ) : action?.kind === "answer" ? (
            answer("Answer", action.entry ?? entry)
          ) : action?.kind === "design" ? (
            answer(
              action.missing ? "Decide about the design" : "Read the design",
              ...([entry, "design"] as const),
            )
          ) : (
            action && <RetryPart {...{ part, source, split }} />
          )
        }
      >
        <small className={"task-state " + tone}>{text}</small>
        <RowTime
          about={{ taskId, step: { plan, step, needsYou: !!action } }}
          scale={scale}
        />
        {why && <small>{why}</small>}
      </TaskRow>
      <div className="step-more">
        {queue && (
          <p>
            <GoesOn queue={queue} />
            <LimitLink queue={queue} projectId={split.projectId} />
          </p>
        )}
        <details>
          <summary>What it does</summary>
          <PartText {...{ part, split }} />
          <PartEditor {...{ part, split }} />
          {/* The row has it when it needs the owner. */}
          {state.kind === "waiting" && split.state.kind === "running" && (
            <div className="now-buttons">
              <LeavePart {...{ part, source, split }} />
            </div>
          )}
        </details>
      </div>
    </li>
  );
}

// For a start of the split that needs the owner.
export function RetryStart({
  launchId,
  split,
  title,
}: {
  launchId: string;
  split: ShownSplit;
  title: string;
}) {
  const { data } = useDucky();
  const { act, off } = useSplitChange(split);
  const problem = offIn(split.projectId, data);
  return (
    <>
      <ActButton
        className="secondary"
        disabled={!!problem}
        {...{ off, title: problem ?? off }}
        aria-label={"Try again: " + title}
        onClick={() => act({ type: "retry", id: split.id, launchId })}
      >
        <RotateCcw />
        Try again
      </ActButton>
      <Reason projectId={split.projectId}>{problem}</Reason>
    </>
  );
}

type One = Props & { part: ShownPart };

function RetryPart({ part, source, split }: One) {
  const { data } = useDucky();
  const problem = offIn(split.projectId, data);
  return (
    <>
      <AskPart {...{ part, problem, source, split }} type="retry" />
      <LeavePart {...{ part, source, split }} />
      <Reason projectId={split.projectId}>{problem}</Reason>
    </>
  );
}

const LeavePart = (props: One) => <AskPart {...props} type="leave" />;

const asks = {
  retry: ["Try again", RotateCcw],
  leave: ["Leave out", SkipForward],
} as const;

// Opens the dialog that says what then happens.
function AskPart({
  part: { launchId, title },
  problem,
  source,
  split,
  type,
}: One & { problem?: string; type: keyof typeof asks }) {
  const { show } = useDucky();
  const { off } = useSplitChange(split);
  const [name, Icon] = asks[type];
  return (
    <ActButton
      className="secondary"
      disabled={!!problem}
      {...{ off, title: problem ?? off }}
      aria-label={`${name}: ${title}`}
      onClick={() =>
        show({
          ...{ kind: "splitChange", split, from: source },
          change: { type, launchId },
        })
      }
    >
      <Icon />
      {name}
    </ActButton>
  );
}

// On the screen of a sub task: where it belongs, and the way back.
export function PartOf({ taskId }: { taskId: string }) {
  const { data, open, shown } = useDucky();
  const found = partOfTask(taskId, data.splits);
  if (!found) return null;
  const { part, split } = found;
  const whole = [...shown.tasks, ...data.tasks].find(
    (t: Task) => t.id === split.taskId,
  );
  const at = numberIn(split, part.key);
  return (
    <p className="part-of">
      {at > 0 && `Sub task ${at} of `}
      <button
        className="inline-action"
        onClick={() => open(whole ? taskEntry(whole) : splitEntry(split))}
      >
        <Layers />
        {split.title}
      </button>
    </p>
  );
}
