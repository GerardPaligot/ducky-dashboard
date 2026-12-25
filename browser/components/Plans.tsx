import { Dialog } from "@base-ui/react/dialog";
import { ChevronRight, Play, X } from "lucide-react";
import { type Condition, type Plan } from "../../shared/schema/plans.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { orchestratorNames, providerNames } from "../../shared/schema/tools.ts";
import { conditionLabel } from "../../shared/plans.ts";
import { taskLabel } from "../../shared/tasks.ts";
import { meetCondition } from "../demo/routes/plans.ts";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { usePlanning, type Planning } from "../lib/plans.ts";
import {
  age,
  planEntry,
  planStatus,
  projectFor,
  projectProblem,
  toolProblem,
} from "../lib/work.ts";
import { unavailableReasons } from "../../shared/schema/projects.ts";
import { StepList } from "./NextSteps.tsx";
import { Section, Status } from "./ui.tsx";

const kinds: Record<Condition["type"], [label: string, item: string]> = {
  agent: ["An agent finishes", "Agent to wait for"],
  pr: ["A pull request is merged", "Pull request to wait for"],
  task: ["A task is completed", "Task to wait for"],
};

export const conditionItem = (condition: Condition) =>
  condition.type === "pr" ? String(condition.number) : condition.id;

type Choice = { type: Condition["type"]; item: string };

export function ConditionPicker({
  value,
  change,
  options,
}: {
  value: Choice;
  change: (value: Choice) => void;
  options: { name: string; condition: Condition }[];
}) {
  const items = options.map((o) => conditionItem(o.condition));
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
          {Object.entries(kinds).map(([type, [label]]) => (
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

function PlanButtons({
  plan,
  planning: { busy, act },
}: {
  plan: Plan;
  planning: Planning;
}) {
  const { data } = useDucky();
  const { orchestrator, projectId } = plan.request;
  const problem =
    projectProblem({ id: projectId }, data) ?? toolProblem(orchestrator, data);
  const unconfirmed = plan.state.kind === "unconfirmed";
  return (
    <>
      {!unconfirmed && (
        <button
          className="secondary"
          disabled={busy || !!problem}
          title={problem}
          onClick={() => act({ type: "start", id: plan.id })}
        >
          <Play />
          Start now
        </button>
      )}
      <button
        className="secondary"
        disabled={busy}
        onClick={() => act({ type: "cancel", id: plan.id })}
      >
        <X />
        {unconfirmed ? "Dismiss" : "Cancel plan"}
      </button>
    </>
  );
}

export function PlannedAgents() {
  const { data, go, open } = useDucky();
  const planning = usePlanning({ notice: true });
  const { list: plans, paused } = data.plans ?? { list: [], paused: false };
  if (!plans.length) return null;
  return (
    <Section title="Planned agents" count={plans.length}>
      {paused && (
        <div className="line plan-paused">
          <span className="waiting">
            Planned starts are paused. Nothing starts by itself.
          </span>
          <button className="textbtn" onClick={() => go("Settings")}>
            Open Settings
          </button>
        </div>
      )}
      {plans.map((plan) => {
        const { tone, label, detail } = planStatus(plan, paused);
        return (
          <div className="session plan" key={plan.id}>
            <button className="row" onClick={() => open(planEntry(plan))}>
              <Status tone={tone}>{label}</Status>
              <b>
                {plan.title}
                <span className="agent-tasks">
                  <span>{conditionLabel(plan.condition, plan.awaited)}</span>
                  {detail && <span className={tone}>{detail}</span>}
                </span>
              </b>
              <ChevronRight />
            </button>
            <div className="plan-buttons">
              <PlanButtons plan={plan} planning={planning} />
            </div>
          </div>
        );
      })}
    </Section>
  );
}

export function PlanDetails({
  plan,
  planning,
}: {
  plan: Plan;
  planning: Planning;
}) {
  const { data, finish, go, show } = useDucky();
  const { busy } = planning;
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
    ["Job", profileOf(request.profile).job],
    ["Orchestrator", orchestratorNames[request.orchestrator]],
    ["Provider", providerNames[request.provider]],
    ["Model", request.model ?? "Default"],
    ["Reasoning", request.reasoning ?? "Default"],
    ["Planned", age(plan.createdAt)],
  ];
  return (
    <>
      <p className="label">Planned agent</p>
      <Dialog.Title>{plan.title}</Dialog.Title>
      <p>{conditionLabel(plan.condition, plan.awaited)}</p>
      <Status tone={tone}>{label}</Status>
      {detail && <p className={tone}>{detail}</p>}
      {state.kind === "unconfirmed" && (
        <p>
          An agent may be running. Check{" "}
          {orchestratorNames[request.orchestrator]} before you start another
          one.
        </p>
      )}
      <div className="flex flex-wrap gap-2 my-4">
        <PlanButtons plan={plan} planning={planning} />
        {state.kind !== "unconfirmed" && (
          <button
            className="secondary"
            disabled={busy || !project}
            onClick={() => {
              // The project page holds the tasks that the form needs.
              go("Projects", project!.id);
              finish({
                kind: "launch",
                profile: request.taskId ? undefined : request.profile,
                plan,
              });
            }}
          >
            Change
          </button>
        )}
        {demoMode && state.kind === "waiting" && (
          <button
            className="secondary"
            disabled={busy}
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
        <p className="muted">
          Its project is unavailable. {gone && unavailableReasons[gone.reason]}
        </p>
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

export function PlanSwitch({ paused }: { paused: boolean }) {
  const { act, busy } = usePlanning({ notice: true });
  return (
    <>
      <h2 className="mt-6">
        Planned agents
        <code>{paused ? "Paused" : "On"}</code>
      </h2>
      <div className="panel notification-choices">
        <label className="row select-project">
          <input
            type="checkbox"
            role="switch"
            checked={!paused}
            disabled={busy}
            onChange={(e) => act({ type: "pause", paused: !e.target.checked })}
          />
          <span>
            <b>Start planned agents</b>
            <small>
              When this is off, planned agents stay listed and none starts by
              itself. Start now still works. It also pauses every workflow.
            </small>
          </span>
        </label>
      </div>
    </>
  );
}
