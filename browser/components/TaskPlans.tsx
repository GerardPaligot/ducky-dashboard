import { ListChecks, User } from "lucide-react";
import { type ReactNode } from "react";
import { linksTask, taskIds } from "../../shared/links.ts";
import { whoIsOn } from "../../shared/occupied.ts";
import { nobodyThere, pausedNote } from "../../shared/plans.ts";
import { type NextSteps } from "../../shared/schema/launch.ts";
import { type Condition, type Plan } from "../../shared/schema/plans.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { toolName } from "../../shared/tool-names.ts";
import { approverOf, mergesItself } from "../../shared/workflows-deciders.ts";
import { useDucky } from "../lib/ducky.ts";
import { projectHash } from "../../shared/page-address.ts";
import { pageHash } from "../lib/navigation.ts";
import {
  awaitedOf,
  botOfPlan,
  isStep,
  nameOfPlan,
  namesFor,
  plansAfter,
  plansOf,
  planSummary,
  pullFor,
  stepsOf,
  toolOfPlan,
  type Planned,
  type PlannedStep,
} from "../../shared/state/planned.ts";
import { waitsBetween, waitsUntil } from "../../shared/state/steps.ts";
import {
  agentEntry,
  ago,
  prEntry,
  roadmapEntry,
  taskEntry,
  type Entry,
} from "../../shared/state/work.ts";
import { colorOf, Round } from "./BotTag.tsx";
import { LimitLink } from "./Limits.tsx";
import { ChangePlan, PlanButtons, startProblem } from "./Plans.tsx";
import { GoesOn } from "./Quotas.tsx";
import { ducky, you, type Mate } from "./Team.tsx";
import { ToolLogo } from "./ToolLogo.tsx";
import { ServicesLink } from "./ui.tsx";

// The planned agents of a task, with the steps of the plans that run. `view` has the
// agents that the page shows with it.
function usePlansOf(task: Task | undefined, view: Snapshot): Planned[] {
  const { data, pulls } = useDucky();
  if (!task) return [];
  const agents = view.agents.filter((a) => taskIds(a, view).includes(task.id));
  return [
    ...plansOf(task, agents, data, pulls),
    ...stepsOf(task, agents, data),
  ];
}

// What a task says when it has a planned agent, and no other one.
export const nobodyYet = (plans: Planned[]) =>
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

// A planned agent of a task. The owner starts, changes or cancels it here.
export const PlannedAgent = ({
  plan,
  ...props
}: {
  plan: Planned;
  from: Entry;
  // What stands above it says its state.
  said?: boolean;
}) =>
  isStep(plan) ? (
    <StepCard plan={plan} said={props.said} />
  ) : (
    <PlanCard plan={plan} {...props} />
  );

// What every planned agent has: who it is, when it starts and what is wrong. `until` is
// what it waits for.
function Card({
  plan,
  until,
  said,
  children,
}: {
  plan: Planned;
  until?: ReactNode;
  said?: boolean;
  children: ReactNode;
}) {
  const { data } = useDucky();
  const { state } = plan;
  const picture = botOfPlan(plan, data)?.picture;
  const tool = toolOfPlan(plan, data);
  const waiting = state.kind === "waiting";
  const paused = waiting && !!data.plans?.paused;
  return (
    <div
      className={waiting ? "plan-card" : "plan-card urgent"}
      style={colorOf(picture)}
    >
      <div className="plan-who">
        <Round picture={picture} planned>
          {tool && <ToolLogo tool={tool} />}
        </Round>
        <div>
          <b>
            {waiting && !paused
              ? nameOfPlan(plan, data) + " starts by itself"
              : said
                ? nameOfPlan(plan, data)
                : planSummary(plan, data).label}
          </b>
          {until && (
            <p>
              {waiting ? "when " : "It was planned for when "}
              {until}
            </p>
          )}
        </div>
      </div>
      {!waiting && <p className="waiting">{state.reason}</p>}
      {state.kind === "unconfirmed" && (
        <p>
          An agent may be running. Check{" "}
          {tool ? orchestratorNames[tool] : "its tool"} before you start another
          one.
        </p>
      )}
      {paused && (
        <p className="waiting">
          Planned starts are paused in <a href={pageHash("Agents")}>Agents</a>,
          so it does not start by itself.
        </p>
      )}
      {children}
    </div>
  );
}

// Why a planned agent that could start still waits.
function Held({
  plan: { state },
  projectId,
  problem,
}: {
  plan: Planned;
  projectId: string;
  problem?: string;
}) {
  // Ducky can know of an outage before the next check of the plan.
  const waiting = state.kind === "waiting" ? state : undefined;
  const note = waiting?.note !== pausedNote ? waiting?.note : undefined;
  const reasons = [...new Set([note, problem])].filter((r) => r !== undefined);
  return reasons.map((reason) => (
    <p key={reason} className="waiting">
      {reason}
      <ServicesLink reason={reason} projectId={projectId} />{" "}
      {reason === note && (
        <>
          <GoesOn queue={waiting?.queue} />
          <LimitLink queue={waiting?.queue} projectId={projectId} />
        </>
      )}
    </p>
  ));
}

function PlanCard({
  plan,
  from,
  said,
}: {
  plan: Plan;
  from: Entry;
  said?: boolean;
}) {
  const { data } = useDucky();
  const { createdAt, request, state } = plan;
  const home = data.projects?.find((p) => p.id === request.projectId);
  const approver = home && approverOf(home.sourceId, data).by;
  const designerName =
    data.bots?.find((b) => b.id === request.designer?.bot?.id)?.name ??
    "A designer";
  const unconfirmed = state.kind === "unconfirmed";
  return (
    <>
      <Card
        plan={plan}
        said={said}
        until={plan.afterOthers ? nobodyThere : <Awaited plan={plan} />}
      >
        <Held
          plan={plan}
          projectId={request.projectId}
          problem={unconfirmed ? undefined : startProblem(plan, data)}
        />
        {request.designer && !unconfirmed && (
          <p>
            {designerName} writes a design first.{" "}
            {approver === "lead"
              ? "The Chief of Staff approves it."
              : "You approve it."}
          </p>
        )}
        {request.workflow && !unconfirmed && (
          <Afterwards plan={plan} steps={request.workflow} />
        )}
        <div className="flex flex-wrap gap-2">
          <PlanButtons plan={plan} main>
            <ChangePlan plan={plan} from={from} />
          </PlanButtons>
        </div>
      </Card>
      <details className="plan-prompt">
        <summary>
          <span>See the prompt</span> ·{" "}
          {orchestratorNames[request.orchestrator]} · {toolName(request)} ·
          planned {ago(createdAt)}
        </summary>
        {request.designer && <pre>{request.designer.prompt}</pre>}
        <pre>{request.prompt}</pre>
      </details>
    </>
  );
}

// A step is changed in its plan. It is tried again or left out there, or in the line Plan.
function StepCard({ plan, said }: { plan: PlannedStep; said?: boolean }) {
  const { data, open } = useDucky();
  const { roadmap, step } = plan;
  const waits = [
    step.after.length > 0 && waitsUntil(step.after, namesFor(plan)),
    waitsBetween(step, roadmap.projectId, data),
  ].filter((text) => typeof text === "string");
  return (
    <Card
      plan={plan}
      said={said}
      until={waits.length > 0 && names.format(waits)}
    >
      <Held plan={plan} projectId={roadmap.projectId} />
      <p>
        It is a step of{" "}
        {roadmap.name
          ? `the plan “${roadmap.name}”, which you approved.`
          : "a plan that you approved."}
      </p>
      <div className="flex flex-wrap gap-2">
        <button className="primary" onClick={() => open(roadmapEntry(roadmap))}>
          <ListChecks />
          Open the plan
        </button>
      </div>
    </Card>
  );
}

const names = new Intl.ListFormat("en");

// Who goes on after a planned agent, until the work comes back to the owner.
function Afterwards({
  plan,
  steps: { local, open, review, fix, final },
}: {
  plan: Plan;
  steps: NextSteps;
}) {
  const { data } = useDucky();
  const { picture } = botOfPlan(plan, data) ?? {};
  const home = data.projects?.find((p) => p.id === plan.request.projectId);
  const author: Mate = { name: nameOfPlan(plan, data), picture };
  const mate = (bot?: { id: string }): Mate =>
    data.bots?.find((b) => b.id === bot?.id) ?? { name: "An agent" };
  const opening: [Mate[], string] = open
    ? [[author], "opens the PR"]
    : [[you], "open the PR"];
  const list: [who: Mate[], does: string][] = [
    local ? [[author], "commits"] : opening,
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
    ...(local && !local.stays ? [opening] : []),
    ...(final
      ? [[[mate(final.check.bot)], "checks it"] as [Mate[], string]]
      : []),
    final &&
    !final.byYou &&
    !local?.stays &&
    home &&
    mergesItself(home.sourceId, data)
      ? [[ducky], "merges"]
      : [[you], "merge"],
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
        // A step already names the task that it waits for.
        const title =
          isStep(plan) || plan.afterOthers
            ? undefined
            : awaitedOf(plan, data).title;
        const asks = plan.state.kind === "stopped" && plan.state.asks;
        return (
          <p key={plan.id} className="waiting">
            {label}
            {!asks && " for this task"}. {detail.replace(/\.$/, "")}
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

// Says that somebody works where the owner plans an agent, because Ducky asks then.
export function AlreadyThere({
  project,
  task,
  pr,
  condition,
}: {
  project: DuckyProject;
  task?: Task;
  pr?: PR;
  // What the planned agent waits for, once the owner chose it.
  condition?: Condition;
}) {
  const { data, pulls } = useDucky();
  const reason = whoIsOn(
    {
      id: "",
      condition,
      request: {
        projectId: project.id,
        prNumber: pr?.number,
        taskId: task?.id,
      },
      taskIds:
        pr && data.tasks.filter((t) => linksTask(pr, t)).map((t) => t.id),
    },
    {
      ...{ agents: data.agents, prs: pulls, tasks: data.tasks },
      assignments: data.assignments ?? [],
      bots: data.bots ?? [],
      projects: data.projects ?? [],
      runs: data.workflows?.runs ?? [],
    },
  );
  if (!reason) return null;
  return (
    <div className="already-planned" role="note">
      <p className="waiting">
        {reason} Ducky asks you again when it is time to start, if this is still
        true.
      </p>
    </div>
  );
}
