import { User } from "lucide-react";
import { type ReactNode } from "react";
import { taskIds } from "../../shared/links.ts";
import { pausedNote } from "../../shared/plans.ts";
import { type NextSteps } from "../../shared/schema/launch.ts";
import { type Plan } from "../../shared/schema/plans.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { orchestratorNames, providerNames } from "../../shared/schema/tools.ts";
import { useDucky } from "../lib/ducky.ts";
import { pageHash, projectHash } from "../lib/navigation.ts";
import {
  awaitedOf,
  botOfPlan,
  nameOfPlan,
  plansAfter,
  plansOf,
  planSummary,
  pullFor,
} from "../lib/planned.ts";
import { usePlanning, type Planning } from "../lib/plans.ts";
import {
  agentEntry,
  ago,
  prEntry,
  taskEntry,
  type Entry,
} from "../lib/work.ts";
import { colorOf, Round } from "./BotTag.tsx";
import { LimitLink } from "./Limits.tsx";
import { ChangePlan, PlanButtons, startProblem } from "./Plans.tsx";
import { you, type Mate } from "./Team.tsx";
import { ToolLogo } from "./ToolLogo.tsx";

// The planned agents of a task. `view` has the agents that the page shows with it.
export function usePlansOf(task: Task | undefined, view: Snapshot) {
  const { data, pulls } = useDucky();
  if (!task) return [];
  const agents = view.agents.filter((a) => taskIds(a, view).includes(task.id));
  return plansOf(task, agents, data, pulls);
}

// What the panel of a task says when it lists no agent, but has a planned one.
export const nobodyYet = (plans: Plan[]) =>
  plans.some((p) => p.state.kind === "unconfirmed")
    ? "An agent may be running on this task."
    : "No agent has worked on this task yet.";

// Finds how to open what a plan names. Undefined when it is not available any more.
function useOpener() {
  const { data, open, projectId, pulls, shown } = useDucky();
  const show = (entry?: Entry) => entry && (() => open(entry));
  const task = (plan: Plan, id: string) => {
    const found = [...shown.tasks, ...data.tasks].find((t) => t.id === id);
    if (found) return show(taskEntry(found));
    const home = data.projects?.find((p) => p.id === plan.request.projectId);
    // Only the page of its project lists every task. A plan that stopped may have done so
    // because the task is gone.
    if (!home || home.id === projectId || plan.state.kind === "stopped") return;
    return () => {
      location.hash = projectHash(home.id, { taskId: id });
    };
  };
  const pull = (plan: Plan, number: number) => {
    const found = pullFor(plan, number, data, pulls);
    return show(found && prEntry(found));
  };
  return {
    awaited(plan: Plan) {
      const { condition } = plan;
      if (condition.type === "task") return task(plan, condition.id);
      if (condition.type === "pr") return pull(plan, condition.number);
      const agent = [...shown.agents, ...data.agents].find(
        (a) => a.id === condition.id,
      );
      return show(agent && agentEntry(agent));
    },
    work(plan: Plan) {
      const { prNumber, taskId } = plan.request;
      return taskId
        ? task(plan, taskId)
        : prNumber
          ? pull(plan, prNumber)
          : undefined;
    },
  };
}

const Named = ({
  open,
  children,
}: {
  open?: () => void;
  children: ReactNode;
}) =>
  open ? (
    <button className="inline-action" onClick={open}>
      {children}
    </button>
  ) : (
    <b>{children}</b>
  );

function Awaited({ plan }: { plan: Plan }) {
  const { data } = useDucky();
  const { name, title, happens } = awaitedOf(plan, data);
  return (
    <>
      <Named open={useOpener().awaited(plan)}>
        {name}
        {title && " " + title}
      </Named>{" "}
      {happens}
    </>
  );
}

// The part of the panel of a task that shows, starts, changes or cancels its planned
// agents.
export function TaskPlans({ task, view }: { task: Task; view: Snapshot }) {
  const plans = usePlansOf(task, view);
  // Kept here, because a plan that started leaves the list before the refusal.
  const planning = usePlanning();
  return (
    <>
      {plans.length > 0 && (
        <section
          className="task-plans"
          aria-label={plans.length > 1 ? "Planned agents" : "Planned agent"}
        >
          <h3>{plans.length > 1 ? "Planned agents" : "Planned agent"}</h3>
          {plans.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              planning={planning}
              from={taskEntry(task)}
            />
          ))}
        </section>
      )}
      {planning.error && (
        <p role="alert" className="failed">
          {planning.error.message}
        </p>
      )}
    </>
  );
}

function PlanCard({
  plan,
  planning,
  from,
}: {
  plan: Plan;
  planning: Planning;
  from: Entry;
}) {
  const { data } = useDucky();
  const { createdAt, request, state } = plan;
  const picture = botOfPlan(plan, data)?.picture;
  const tool = orchestratorNames[request.orchestrator];
  const waiting = state.kind === "waiting";
  const paused = waiting && !!data.plans?.paused;
  const problem =
    state.kind === "unconfirmed" ? undefined : startProblem(plan, data);
  // Ducky can know of an outage before the next check of the plan.
  const note = waiting && state.note !== pausedNote ? state.note : undefined;
  const reasons = [...new Set([note, problem])].filter((r) => r !== undefined);
  return (
    <>
      <div
        className={waiting ? "plan-card" : "plan-card urgent"}
        style={colorOf(picture)}
      >
        <div className="plan-who">
          <Round picture={picture} planned>
            <ToolLogo tool={request.orchestrator} />
          </Round>
          <div>
            <b>
              {waiting && !paused
                ? nameOfPlan(plan, data) + " starts by itself"
                : planSummary(plan, data).label}
            </b>
            <p>
              {waiting ? "when " : "It was planned for when "}
              <Awaited plan={plan} />
            </p>
          </div>
        </div>
        {!waiting && <p className="waiting">{state.reason}</p>}
        {state.kind === "unconfirmed" && (
          <p>
            An agent may be running. Check {tool} before you start another one.
          </p>
        )}
        {paused && (
          <p className="waiting">
            Planned starts are paused in <a href={pageHash("Agents")}>Agents</a>
            , so it does not start by itself.
          </p>
        )}
        {reasons.map((reason) => (
          <p key={reason} className="waiting">
            {reason}{" "}
            {waiting && reason === note && (
              <LimitLink queue={state.queue} projectId={request.projectId} />
            )}
          </p>
        ))}
        {request.workflow && state.kind !== "unconfirmed" && (
          <Afterwards plan={plan} steps={request.workflow} />
        )}
        <div className="flex flex-wrap gap-2">
          <PlanButtons plan={plan} planning={planning}>
            <ChangePlan plan={plan} busy={planning.busy} from={from} />
          </PlanButtons>
        </div>
      </div>
      <details className="plan-prompt">
        <summary>
          <span>See the prompt</span> · {tool} ·{" "}
          {providerNames[request.provider]} · planned {ago(createdAt)}
        </summary>
        <pre>{request.prompt}</pre>
      </details>
    </>
  );
}

const names = new Intl.ListFormat("en");

// Who goes on after a planned agent, until the work comes back to the owner.
function Afterwards({
  plan,
  steps: { open, review, fix },
}: {
  plan: Plan;
  steps: NextSteps;
}) {
  const { data } = useDucky();
  const { picture } = botOfPlan(plan, data) ?? {};
  const author: Mate = { name: nameOfPlan(plan, data), picture };
  const mate = (bot?: { id: string }): Mate =>
    data.bots?.find((b) => b.id === bot?.id) ?? { name: "An agent" };
  const list: [who: Mate[], does: string][] = [
    open ? [[author], "opens the PR"] : [[you], "open the PR"],
    ...(review
      ? [
          [
            review.map((r) => mate(r.bot)),
            review.length > 1 ? "review" : "reviews",
          ] as [Mate[], string],
        ]
      : []),
    ...(fix
      ? [[[fix.bot ? mate(fix.bot) : author], "fixes"] as [Mate[], string]]
      : []),
    [[you], "merge"],
  ];
  return (
    <div className="afterwards">
      Then
      <ol aria-label="Next steps">
        {list.map(([who, does]) => (
          <li key={does}>
            {who.map(({ name, picture }, i) => (
              <Round key={name + i} picture={picture}>
                <User />
              </Round>
            ))}
            <span>
              {names.format(
                who.map(({ name }) => (name === you.name ? "you" : name)),
              )}{" "}
              {does}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// Says which agents start once an item is done. The confirmation of a merge names the
// tasks that it completes, and keeps the owner there.
export function StartsAfter({
  entry,
  completes,
  confirming,
}: {
  entry: Entry;
  completes?: string[];
  confirming?: boolean;
}) {
  const { data } = useDucky();
  const { work } = useOpener();
  const plans = plansAfter(entry, data, completes);
  if (!plans.length) return null;
  return (
    <div className="starts-after">
      {plans.map((plan) => (
        <p key={plan.id}>
          {nameOfPlan(plan, data)} starts on{" "}
          <Named open={confirming ? undefined : work(plan)}>{plan.title}</Named>{" "}
          after this.
        </p>
      ))}
      {data.plans?.paused && (
        <p className="waiting">
          Planned starts are paused, so nothing starts by itself.
        </p>
      )}
    </div>
  );
}

// Warns before a second agent starts on a task by mistake.
export function AlreadyPlanned({
  task,
  view,
  except,
}: {
  task?: Task;
  view: Snapshot;
  // The plan that the form changes.
  except?: Plan;
}) {
  const { data } = useDucky();
  const plans = usePlansOf(task, view).filter((p) => p.id !== except?.id);
  if (!plans.length) return null;
  return (
    <div className="already-planned" role="note">
      {plans.map((plan) => {
        const { label, detail } = planSummary(plan, data);
        const { title } = awaitedOf(plan, data);
        return (
          <p key={plan.id} className="waiting">
            {label} for this task. {detail.replace(/\.$/, "")}
            {plan.state.kind === "waiting" && title && ` (${title})`}.
            {plan.state.kind === "waiting" &&
              data.plans?.paused &&
              " Planned starts are paused."}
          </p>
        );
      })}
    </div>
  );
}
