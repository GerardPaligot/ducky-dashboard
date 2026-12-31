import { ClickNote, ClickState } from "./ClickNotes.tsx";
import { onPlan, useOff } from "../lib/clicking.ts";
import { useKept } from "../lib/forms.ts";
import { Dialog } from "@base-ui/react/dialog";
import { ChevronRight, Clock, Play, X } from "lucide-react";
import { type ReactNode, Fragment } from "react";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Condition, type Plan } from "../../shared/schema/plans.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { firstLimits, runningName } from "../../shared/limits.ts";
import { planLabel } from "../../shared/plans.ts";
import { taskLabel, hasCode } from "../../shared/tasks.ts";
import { meetCondition } from "../demo/routes/plans.ts";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { pageHash } from "../lib/navigation.ts";
import { pauseScope, usePlanning, type Awaited } from "../lib/plans.ts";
import {
  age,
  planEntry,
  planStatus,
  projectFor,
  projectProblem,
  type Entry,
} from "../../shared/state/work.ts";
import { toolProblem, nameOf } from "../../shared/state/computers.ts";
import { LimitLink, limitName } from "./Limits.tsx";
import { StepList } from "./NextSteps.tsx";
import { GoesOn } from "./Quotas.tsx";
import { ActButton, Section, Status, Reason } from "./ui.tsx";

const kinds: Record<Condition["type"], [label: string, item: string]> = {
  agent: ["An agent finishes", "Agent to wait for"],
  pr: ["A pull request is merged", "Pull request to wait for"],
  task: ["A task is completed", "Task to wait for"],
};

const conditionItem = (condition: Condition) =>
  condition.type === "pr" ? String(condition.number) : condition.id;

type ConditionOption = Awaited & { name: string };

type Choice = { type: Condition["type"]; item: string };

function ConditionPicker({
  value,
  change,
  options,
}: {
  value: Choice;
  change: (value: Choice) => void;
  options: ConditionOption[];
}) {
  const { project } = useDucky();
  const items = options.map((o) => conditionItem(o.condition));
  // Without a code service, there is no pull request to wait for.
  const offered = Object.entries(kinds).filter(
    ([type]) => type !== "pr" || !project || hasCode(project),
  );
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3">
      <label>
        Start when
        <select
          value={value.type}
          onChange={(e) =>
            change({ type: e.target.value as Condition["type"], item: "" })
          }
        >
          {offered.map(([type, [label]]) => (
            <option key={type} value={type}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        {kinds[value.type][1]}
        <select
          value={value.item}
          onChange={(e) => change({ ...value, item: e.target.value })}
        >
          <option value="">
            {options.length ? "Choose" : "Nothing to wait for"}
          </option>
          {value.item && !items.includes(value.item) && (
            <option value={value.item} disabled>
              No longer available
            </option>
          )}
          {options.map((o, i) => (
            <option key={items[i]} value={items[i]}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

type Awaitable = Record<Condition["type"], ConditionOption[]>;

// Whether a launch starts now or later, and what it then waits for.
export function useSchedule({
  plan,
  plannable,
  agents,
  prs,
  tasks,
}: {
  // The plan that is changed.
  plan?: Plan;
  plannable: boolean;
  // What a launch of the project can wait for.
  agents: Agent[];
  prs: PR[];
  tasks: Pick<Task, "id" | "title">[];
}) {
  const awaitable: Awaitable = {
    agent: agents
      .filter(
        (a) => !a.chat && (a.status === "running" || a.status === "waiting"),
      )
      .map((a) => ({
        name: `${a.title} · ${a.workspace?.name ?? a.provider}`,
        title: a.title,
        condition: { type: "agent", id: a.id },
      })),
    pr: prs.map((p) => ({
      name: `#${p.number} · ${p.title}`,
      title: p.title,
      condition: { type: "pr", number: p.number },
    })),
    task: tasks.map((t) => ({
      name: t.title,
      title: t.title,
      condition: { type: "task", id: t.id },
    })),
  };
  const [later, setLater] = useKept("later", !!plan);
  const [condition, change] = useKept<Choice>("condition", {
    type: plan?.condition.type ?? "agent",
    item: plan ? conditionItem(plan.condition) : "",
  });
  const planning = plannable && later;
  const options = awaitable[condition.type];
  const awaited = options.find(
    (o) => conditionItem(o.condition) === condition.item,
  );
  return {
    fixed: !!plan,
    plannable,
    later,
    setLater(value: boolean, first?: string) {
      setLater(value);
      if (value && !condition.item && first)
        change({ type: "task", item: first });
    },
    condition,
    change,
    options,
    planning,
    // What the launch waits for. Absent when it starts now.
    awaited: planning ? awaited : undefined,
    problem: planning
      ? awaited
        ? undefined
        : "Choose what the start waits for."
      : plan
        ? "This work cannot be planned."
        : undefined,
  };
}

export function ScheduleFields({
  schedule: { fixed, later, setLater, condition, change, options },
  first,
}: {
  schedule: ReturnType<typeof useSchedule>;
  // The task to wait for unless the owner chooses something else.
  first?: string;
}) {
  return (
    <fieldset className="plan-choice">
      <legend className="sr-only">Start</legend>
      {!fixed && (
        <div className="flex flex-wrap gap-4">
          {[false, true].map((value) => (
            <label key={String(value)}>
              <input
                type="radio"
                name="start"
                checked={later === value}
                onChange={() => setLater(value, first)}
              />
              {value ? "Start later" : "Start now"}
            </label>
          ))}
        </div>
      )}
      {later && (
        <ConditionPicker value={condition} change={change} options={options} />
      )}
    </fieldset>
  );
}

// Why a planned agent cannot start now, even with a click.
export const startProblem = (
  { request: { computer, orchestrator, projectId } }: Plan,
  overview: Snapshot,
) =>
  projectProblem({ id: projectId }, overview) ??
  toolProblem(orchestrator, overview, computer);

export function PlanButtons({
  plan,
  main,
  closes,
  children,
}: {
  plan: Plan;
  // The panel of the plan has nothing more to show.
  closes?: boolean;
  // The first one is what the owner most likely wants.
  main?: boolean;
  // What stands between the start and the end of the plan, unless it asks.
  children?: ReactNode;
}) {
  const { data, finish } = useDucky();
  const planning = usePlanning();
  const act = (type: "start" | "wait" | "cancel") => {
    if (planning.act(type, plan) && closes) finish();
  };
  const off = useOff(onPlan(plan));
  const problem = startProblem(plan, data);
  const unconfirmed = plan.state.kind === "unconfirmed";
  const asks = plan.state.kind === "stopped" && plan.state.asks;
  const first = main ? "primary" : "secondary";
  return (
    <>
      {asks && (
        <ActButton
          className={first}
          {...{ off, title: off }}
          onClick={() => act("wait")}
        >
          <Clock />
          Wait until it is finished
        </ActButton>
      )}
      {!unconfirmed && (
        <ActButton
          className={asks ? "secondary" : first}
          disabled={!!problem}
          off={off}
          title={problem ?? off}
          onClick={() => act("start")}
        >
          <Play />
          {asks ? "Start it anyway" : "Start now"}
        </ActButton>
      )}
      {!asks && children}
      <ActButton
        className={unconfirmed ? first : "secondary"}
        {...{ off, title: off }}
        onClick={() => act("cancel")}
      >
        <X />
        {unconfirmed ? "Dismiss" : asks ? "Cancel the plan" : "Cancel plan"}
      </ActButton>
      <Reason projectId={plan.request.projectId}>{off}</Reason>
    </>
  );
}

// Opens the form with the settings of a plan. Nothing may have started from it yet.
export function ChangePlan({
  plan,
  from,
}: {
  plan: Plan;
  // The task to show again after the form.
  from?: Entry;
}) {
  const { data, show } = useDucky();
  const off = useOff(onPlan(plan));
  const project = projectFor(planEntry(plan), data);
  if (plan.state.kind === "unconfirmed") return null;
  return (
    <ActButton
      className="secondary"
      {...{ off, title: off }}
      disabled={!project}
      onClick={() =>
        show({
          kind: "launch",
          profile: plan.request.taskId ? undefined : plan.request.profile,
          plan,
          from,
        })
      }
    >
      Change
    </ActButton>
  );
}

export function PlannedAgents() {
  const { data, go, open } = useDucky();
  const { list: plans, paused } = data.plans ?? { list: [], paused: false };
  if (!plans.length) return null;
  return (
    <Section title="Planned agents" count={plans.length}>
      {paused && (
        <div className="line plan-paused">
          <span className="waiting">
            Planned starts are paused. Nothing starts by itself.
          </span>
          <button className="textbtn" onClick={() => go("Agents")}>
            Open Agents
          </button>
        </div>
      )}
      {plans.map((plan) => {
        const { tone, label, detail } = planStatus(plan, paused);
        return (
          <Fragment key={plan.id}>
            <div className="session plan">
              <button className="row" onClick={() => open(planEntry(plan))}>
                <ClickState on={onPlan(plan)}>
                  <Status tone={tone}>{label}</Status>
                </ClickState>
                <b>
                  {plan.title}
                  <span className="agent-tasks">
                    <span>{planLabel(plan)}</span>
                    {detail && (
                      <span className={tone}>
                        {detail}{" "}
                        {plan.state.kind === "waiting" && (
                          <GoesOn queue={plan.state.queue} />
                        )}
                      </span>
                    )}
                  </span>
                </b>
                <ChevronRight />
              </button>
              <div className="plan-buttons">
                {plan.state.kind === "waiting" && (
                  <LimitLink
                    className="secondary"
                    queue={plan.state.queue}
                    projectId={plan.request.projectId}
                  />
                )}
                <PlanButtons plan={plan} />
              </div>
            </div>
            <ClickNote on={onPlan(plan)} small />
          </Fragment>
        );
      })}
    </Section>
  );
}

export function PlanDetails({ plan }: { plan: Plan }) {
  const { data, show } = useDucky();
  const off = useOff(onPlan(plan));
  const paused = !!data.plans?.paused;
  const project = projectFor(planEntry(plan), data);
  const gone = data.unavailable?.find((p) => p.id === plan.request.projectId);
  const { request, state } = plan;
  const { tone, label, detail } = planStatus(plan, paused);
  const facts = [
    ["Project", project?.name ?? gone?.name ?? "Unavailable"],
    ["Task", request.taskId && taskLabel(request.taskId)],
    ["Pull request", request.prNumber && "#" + request.prNumber],
    ["Bot", data.bots?.find((b) => b.id === request.bot?.id)?.name],
    ["Work", profileOf(request.profile).use],
    ["Computer", nameOf(data, request.computer)],
    ["Orchestrator", orchestratorNames[request.orchestrator]],
    ["Provider", toolName(request)],
    ["Model", request.model ?? "Default"],
    ["Reasoning", request.reasoning ?? "Default"],
    ["Planned", age(plan.createdAt)],
  ];
  return (
    <>
      <p className="label">Planned agent</p>
      <Dialog.Title>{plan.title}</Dialog.Title>
      <p>{planLabel(plan)}</p>
      <ClickState on={onPlan(plan)}>
        <Status tone={tone}>{label}</Status>
      </ClickState>
      <ClickNote on={onPlan(plan)} />
      {detail && (
        <p className={tone}>
          {detail}{" "}
          {state.kind === "waiting" && (
            <>
              <GoesOn queue={state.queue} />
              <LimitLink
                className="inline-action"
                queue={state.queue}
                projectId={request.projectId}
              />
            </>
          )}
        </p>
      )}
      {state.kind === "unconfirmed" && (
        <p>
          An agent may be running. Check{" "}
          {orchestratorNames[request.orchestrator]} before you start another
          one.
        </p>
      )}
      <div className="flex flex-wrap gap-2 my-4">
        <PlanButtons plan={plan} closes>
          <ChangePlan plan={plan} />
        </PlanButtons>
        {demoMode && state.kind === "waiting" && (
          <button
            className="secondary"
            disabled={!!off}
            onClick={() => {
              meetCondition(plan.id);
              show();
            }}
          >
            Simulate: condition met
          </button>
        )}
      </div>
      {!project && state.kind !== "unconfirmed" && (
        <p className="muted">Its project is unavailable. {gone?.detail}</p>
      )}
      {facts.map(
        ([name, value]) =>
          value && (
            <div className="line" key={name}>
              <small>{name}</small>
              <span className="break-anywhere">{value}</span>
            </div>
          ),
      )}
      <h3 className="mt-4">Approved prompt</h3>
      <pre>{request.prompt}</pre>
      {request.workflow && (
        <>
          <h3>Next steps</h3>
          <StepList steps={request.workflow} />
        </>
      )}
    </>
  );
}

export function PlanSwitch({
  paused,
  reason,
}: Pick<NonNullable<Snapshot["plans"]>, "paused" | "reason">) {
  const { pause } = usePlanning();
  const { running } = useDucky().data.limits ?? firstLimits;
  return (
    <>
      <h2 className="mt-6">
        Planned agents
        <code>{paused ? "Paused" : "On"}</code>
      </h2>
      <div className="panel notification-choices">
        {paused && reason && (
          <div className="line plan-paused" role="status">
            <span className="waiting">
              Ducky paused the planned starts itself. {reason}
            </span>
          </div>
        )}
        <label className="row select-project">
          <input
            type="checkbox"
            role="switch"
            checked={!paused}
            onChange={(e) => pause(!e.target.checked)}
          />
          <span>
            <b>Start planned agents</b>
            <small>
              When this is off, planned agents stay listed and none starts by
              itself. Start now still works. It also pauses every workflow and
              every plan that you approved.
            </small>
          </span>
        </label>
        <ClickNote scope={pauseScope} />
        <div className="line plan-limit">
          <span>
            {runningName}: <b>{limitName(running)}</b>
          </span>
          <a href={pageHash("Settings")}>Change in Settings</a>
        </div>
      </div>
    </>
  );
}
