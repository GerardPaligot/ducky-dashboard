import {
  Check,
  FastForward,
  Pencil,
  ScrollText,
  Square,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { isOver } from "../../shared/roadmaps.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  type RoadmapMessage,
  type ShownRoadmap,
  type ShownStep,
} from "../../shared/schema/roadmaps.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { mergesItself } from "../../shared/workflows-deciders.ts";
import { advance } from "../demo/routes/roadmaps.ts";
import { demoMode } from "../lib/connection.ts";
import { onRoadmap } from "../lib/clicking.ts";
import { useDucky } from "../lib/ducky.ts";
import { type LineId } from "../../shared/state/stage-line.ts";
import { workersOf } from "../../shared/state/planned.ts";
import { useRoadmapChange } from "../lib/roadmaps.ts";
import {
  actionOfStep,
  agentsOfStep,
  entryOfStep,
  nextOfStep,
  nowOfStep,
  pullsOfStep,
  type StepAction as Action,
} from "../../shared/state/step-row.ts";
import {
  agentsAtWork,
  approvalProblem,
  doneOf,
  leadName,
  mergeNote,
  namesOf,
  overNote,
  planTitle,
  stacksIn,
  revisedBy,
  type Names,
} from "../../shared/state/steps.ts";
import { losersOf, planLines } from "../../shared/state/plans-between.ts";
import { scaleOf } from "../../shared/state/step-time.ts";
import {
  age,
  agentEntry,
  offIn,
  taskEntry,
  type Entry,
} from "../../shared/state/work.ts";
import { ClickNote, ClickState } from "./ClickNotes.tsx";
import { LimitLink } from "./Limits.tsx";
import { MergeButton } from "./Merge.tsx";
import { FilesLine, Losers } from "./PlanNotes.tsx";
import { PlanLines } from "./PlanLines.tsx";
import { PlanProgress } from "./PlanProgress.tsx";
import { GoesOn } from "./Quotas.tsx";
import { GoOnOrLeave, RetryOrLeave, Said, StepReasons } from "./PlanStep.tsx";
import { RowTime } from "./StepTime.tsx";
import { TaskAgents } from "./TaskAgents.tsx";
import { TaskColumns, TaskPulls, TaskRow } from "./TaskRow.tsx";
import { ActButton, Reason, Status } from "./ui.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";

// The plans of the Chief of Staff for a project. Another project has other lines.
export const Roadmaps = ({ project }: { project: DuckyProject }) => (
  <Plans key={project.id} project={project} />
);

function Plans({ project }: { project: DuckyProject }) {
  const { data, spot } = useDucky();
  const focus = useKeptFocus<HTMLDivElement>(".roadmap, .plan-line");
  const lines = planLines(project.id, data);
  // Later, only the owner closes one or opens another.
  const [opened, setOpened] = useState(() =>
    lines.length === 1 || lines[0]?.needsYou ? lines[0].topic : undefined,
  );
  const asked = lines.find((l) => l.plans.some((r) => r.id === spot))?.topic;
  if (asked && asked !== opened) setOpened(asked);
  const [first] = lines;
  // The one that is alone counts as open, also once there is another.
  if (lines.length === 1 && opened !== first.topic) setOpened(first.topic);
  if (!first) return null;
  const card = (roadmap: ShownRoadmap) => (
    <Roadmap key={roadmap.id} roadmap={roadmap} />
  );
  return (
    <div {...focus}>
      {lines.length === 1 ? (
        first.plans.map(card)
      ) : (
        <PlanLines
          lines={lines}
          opened={opened}
          choose={({ topic }) =>
            setOpened(topic === opened ? undefined : topic)
          }
        >
          {({ plans }) => plans.map(card)}
        </PlanLines>
      )}
    </div>
  );
}

function Roadmap({ roadmap }: Shown) {
  const { arrived, data, shown, spot } = useDucky();
  const { id, message, state, steps } = roadmap;
  const card = useRef<HTMLElement>(null);
  useEffect(() => {
    if (spot !== id) return;
    card.current?.focus({ preventScroll: true });
    card.current?.scrollIntoView();
    arrived();
  }, [spot]);
  const revised = revisedBy(roadmap, data);
  const names = namesOf(steps, revised?.steps);
  const { title, tone } = planTitle(roadmap, data);
  const workers = workersOf(shown);
  const scale = scaleOf(
    steps.map(({ taskId }) => ({ taskId })),
    data,
  );
  const list = (over: boolean) => (
    <ol>
      {steps.map(
        (step, i) =>
          isOver(step.state) === over && (
            <Step
              key={step.key}
              {...{ roadmap, step, names, workers, scale }}
              number={i + 1}
            />
          ),
      )}
    </ol>
  );
  const over = steps.filter((s) => isOver(s.state));
  return (
    <section className="roadmap" aria-label={title} tabIndex={-1} ref={card}>
      <h2 className="flex-wrap">
        {title}
        {(state.kind === "running" || state.kind === "proposed") && (
          <RenamePlan id={id} />
        )}
        <ClickState on={onRoadmap(id)}>
          <Status tone={tone}>
            <StateText roadmap={roadmap} />
          </Status>
        </ClickState>
        {state.kind === "running" && <StopPlan id={id} />}
      </h2>
      <ClickNote on={onRoadmap(id)} />
      <div className="panel">
        {/* Nothing of a refused one started. */}
        {state.kind !== "refused" && <PlanProgress plan={roadmap} />}
        <div className="roadmap-intro">
          <Intro roadmap={roadmap} names={names} revised={!!revised} />
        </div>
        <TaskColumns />
        {over.length > 0 && (
          <details className="steps-over">
            <summary>{overNote(over)}</summary>
            {list(true)}
          </details>
        )}
        {over.length < steps.length && list(false)}
        {message && <Message message={message} asked={state.kind} />}
        {state.kind === "proposed" && <Notes roadmap={roadmap} />}
        <div className="roadmap-actions">
          {/* A second Enter must not reach the button that takes the same place. */}
          <Decisions key={state.kind} roadmap={roadmap} names={names} />
        </div>
      </div>
    </section>
  );
}

function RenamePlan({ id }: { id: string }) {
  const { show } = useDucky();
  const { off } = useRoadmapChange(id);
  return (
    <ActButton
      className="textbtn plan-rename"
      {...{ off, title: off ?? "Rename the plan" }}
      aria-label="Rename the plan"
      onClick={() => show({ kind: "renameRoadmap", id })}
    >
      <Pencil />
    </ActButton>
  );
}

function StopPlan({ id }: { id: string }) {
  const { show } = useDucky();
  const { off } = useRoadmapChange(id);
  return (
    <ActButton
      className="secondary"
      {...{ off, title: off }}
      aria-label="Stop the plan"
      onClick={() =>
        show({ kind: "roadmapChange", id, change: { type: "stop" } })
      }
    >
      <Square />
      Stop
    </ActButton>
  );
}

function StateText({ roadmap }: Shown) {
  const { createdAt, state } = roadmap;
  switch (state.kind) {
    case "proposed":
      return `Proposed ${ago(createdAt)}`;
    case "refused":
      return `Refused ${ago(state.at)}`;
    case "running":
      return doneOf(roadmap);
    case "stopped":
      return `Stopped ${ago(state.at)}`;
    case "done":
      return `Finished ${ago(state.at)}`;
  }
}

const ago = (date: string) => {
  const text = age(date);
  return text === "now" ? "just now" : text + " ago";
};

type Shown = { roadmap: ShownRoadmap };

function Intro({
  roadmap,
  names,
  revised,
}: Shown & { names: Names; revised: boolean }) {
  const { data, go } = useDucky();
  const { projectId, state, steps } = roadmap;
  const home = data.projects?.find((p) => p.id === projectId);
  const merges =
    state.kind === "proposed" &&
    mergeNote(
      steps,
      names,
      !!home && mergesItself(home.sourceId, data),
      stacksIn(home?.sourceId, data),
    );
  const lead = leadName(projectId, data);
  const paused = data.plans?.paused && (
    <p className="waiting">
      Planned starts are paused, so no step starts.{" "}
      <button className="textbtn" onClick={() => go("Agents")}>
        Open Agents
      </button>
    </p>
  );
  switch (state.kind) {
    case "proposed":
      return (
        <>
          <p>
            {revised
              ? `${lead} proposes to change the steps that did not start. The plan goes on as it is until you approve.`
              : `${lead} proposes this plan. Nothing starts before you approve it. Then Ducky starts every step, and asks you nothing more.`}
          </p>
          {merges && <p>{merges}</p>}
          {paused}
        </>
      );
    case "refused":
      return (
        <p>
          Nothing of it started.{" "}
          {state.reason
            ? `${lead} can read your reason: “${state.reason}”`
            : `You gave no reason.`}
        </p>
      );
    case "running":
      return paused;
    case "stopped":
      return <AtWork roadmap={roadmap} />;
    case "done":
      return <p>Every step is done or left out.</p>;
  }
}

// What the approval means for the other work of the project.
function Notes({ roadmap }: Shown) {
  const { data } = useDucky();
  return (
    <div className="roadmap-notes">
      <FilesLine plan={roadmap} />
      <Losers list={losersOf(roadmap, data)} />
    </div>
  );
}

// The agents that go on after a stop. The rows lead to them.
function AtWork({ roadmap }: Shown) {
  const { data } = useDucky();
  const count = agentsAtWork(roadmap, data).length;
  return (
    <p>
      {!count
        ? "Nothing new starts, and none of its agents works."
        : count === 1
          ? "Nothing new starts. 1 agent still works, and goes on unless you stop it."
          : `Nothing new starts. ${count} agents still work, and go on unless you stop them.`}
    </p>
  );
}

// The agents and the tasks that every row reads.
type Rows = Shown & {
  names: Names;
  workers: Map<string, Agent[]>;
  // How long each bar is.
  scale: number;
};

function Step({
  roadmap,
  step,
  number,
  names,
  workers,
  scale,
}: Rows & { step: ShownStep; number: number }) {
  const { data, open, pulls, shown } = useDucky();
  const { changes, problem, state, taskId, title, url } = step;
  const queue = state.kind === "waiting" ? state.queue : undefined;
  const task = [...shown.tasks, ...data.tasks].find((t) => t.id === taskId);
  const entry = entryOfStep(step, task ? [task] : [], data);
  const agents = agentsOfStep(step, workers.get(taskId) ?? [], data);
  const { text, tone, why } = nowOfStep(step, roadmap, names, data, pulls);
  const action = actionOfStep(step, roadmap, data, pulls);
  // The owner decides about all of it. Later, the panel of the task has the reasons.
  const isWhole = roadmap.state.kind === "proposed" || !task;
  return (
    <li>
      <TaskRow
        lead={
          <span className="step-number" aria-hidden>
            {number}
          </span>
        }
        title={
          <>
            <span className="sr-only">Step {number}. </span>
            {title}
          </>
        }
        id={taskId}
        open={task && (() => open(taskEntry(task)))}
        url={url}
        agents={
          <TaskAgents
            task={task ?? { id: taskId, title }}
            agents={agents}
            see={entry && ((line) => open(entry, line))}
            step={{
              projectId: roadmap.projectId,
              next: nextOfStep(step, roadmap, agents, data),
            }}
          />
        }
        pulls={<TaskPulls {...pullsOfStep(step, shown, pulls)} />}
        actions={action && <StepAction {...{ action, entry, roadmap, step }} />}
      >
        <small className={"task-state " + tone}>{text}</small>
        <RowTime
          about={{ taskId, step: { plan: roadmap, step, needsYou: !!action } }}
          scale={scale}
        />
        {why && <small>{why}</small>}
      </TaskRow>
      {isWhole && (
        <div className="step-more">
          <StepReasons plan={roadmap} step={step} />
          {/* The panel of a task says it too, when there is one. */}
          {queue && roadmap.state.kind === "running" && (
            <p>
              <GoesOn queue={queue} />
              <LimitLink queue={queue} projectId={roadmap.projectId} />
            </p>
          )}
          {changes.length > 0 && (
            <div className="waiting">
              Changed since the proposal:
              <ul>
                {changes.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            </div>
          )}
          {problem && <p className="failed">{problem}</p>}
        </div>
      )}
    </li>
  );
}

// What a row that needs the owner offers.
function StepAction({
  action,
  entry,
  roadmap,
  step,
}: Shown & { action: Action; entry?: Entry; step: ShownStep }) {
  const { open } = useDucky();
  const button = (label: string, to?: Entry, line?: LineId) =>
    to && (
      <button
        className="secondary"
        aria-label={`${label}: ${step.title}`}
        onClick={() => open(to, line)}
      >
        {label}
      </button>
    );
  switch (action.kind) {
    case "merge":
      return <MergeButton pr={action.pr} />;
    case "answer":
      return button("Answer", action.entry ?? entry);
    case "design":
      return button(
        action.missing ? "Decide about the design" : "Read the design",
        entry,
        "design",
      );
    case "retry":
      return <RetryOrLeave plan={roadmap} step={step} />;
    case "lost":
      return <GoOnOrLeave plan={roadmap} step={step} />;
  }
}

const sending: Record<RoadmapMessage["state"]["kind"], [string, string]> = {
  waiting: ["idle", "Not sent"],
  unconfirmed: ["waiting", "Not confirmed"],
  sent: ["passed", "Sent"],
  failed: ["failed", "Not sent"],
};

function Message({
  message: { agentId, problem, reason, state, text, title },
  asked,
}: {
  message: RoadmapMessage;
  asked: ShownRoadmap["state"]["kind"];
}) {
  const { data, open } = useDucky();
  const agent = data.agents.find((a) => a.id === agentId);
  const [tone, label] = sending[state.kind];
  return (
    <div className="roadmap-message">
      <div className="step-head">
        <h3>
          Message to{" "}
          {agent ? (
            <button onClick={() => open(agentEntry(agent))}>{title}</button>
          ) : (
            title
          )}
        </h3>
        {asked !== "proposed" && <Status tone={tone}>{label}</Status>}
      </div>
      {asked === "proposed" && (
        <p>Ducky sends it when you approve, and never later.</p>
      )}
      <Said name="Why">{reason}</Said>
      <Said name="Text">{text}</Said>
      {asked === "proposed" && problem && <p className="failed">{problem}</p>}
      {state.kind === "failed" && <p className="failed">{state.reason}</p>}
      {state.kind === "unconfirmed" && (
        <p className="waiting">
          Ducky does not know if the agent got it, and does not send it again.
          Look at its conversation.
        </p>
      )}
    </div>
  );
}

function Decisions({ roadmap, names }: Shown & { names: Names }) {
  const { data, show } = useDucky();
  const { id, projectId, state, version } = roadmap;
  const { act, off } = useRoadmapChange(id);
  const problem =
    state.kind === "proposed" &&
    (offIn(projectId, data) ?? approvalProblem(roadmap, names));
  const prompts = (
    <button
      className="secondary"
      onClick={() => show({ kind: "roadmapPrompts", id })}
    >
      <ScrollText />
      Read the prompts
    </button>
  );
  if (state.kind === "proposed")
    return (
      <>
        <ActButton
          className="primary"
          disabled={!!problem}
          {...{ off, title: off }}
          onClick={() => act({ type: "approve", id, version })}
        >
          <Check />
          Approve
        </ActButton>
        <ActButton
          className="secondary"
          {...{ off, title: off }}
          onClick={() => show({ kind: "editRoadmap", id })}
        >
          <Pencil />
          Change
        </ActButton>
        {prompts}
        <ActButton
          className="secondary"
          {...{ off, title: off }}
          onClick={() => show({ kind: "refuseRoadmap", id })}
        >
          <X />
          Refuse
        </ActButton>
        <Reason>{problem || off}</Reason>
      </>
    );
  if (state.kind === "running")
    return (
      demoMode && (
        <button className="secondary" onClick={() => advance(id)}>
          <FastForward />
          Simulate: work goes on
        </button>
      )
    );
  return (
    <>
      <ActButton
        className="secondary"
        {...{ off, title: off }}
        onClick={() => act({ type: "dismiss", id })}
      >
        <X />
        Dismiss
      </ActButton>
      <Reason>{off}</Reason>
    </>
  );
}
