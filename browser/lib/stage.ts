import { hasCode } from "../../shared/tasks.ts";
import { askingBlock, placeOf } from "../../shared/blocked.ts";
import {
  completionState,
  describeCompletion,
  isDue,
  isOver as hasEnded,
} from "../../shared/completions.ts";
import { designLabel, isOpen } from "../../shared/designs.ts";
import { checkState, lastCheck } from "../../shared/final.ts";
import { pullsProblem, taskIds, taskPRs } from "../../shared/links.ts";
import { mergeRefusal } from "../../shared/merge.ts";
import { pausedNote } from "../../shared/plans.ts";
import {
  needsOwner,
  progressLabel,
  progressOf,
  progressTone,
} from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import {
  type CompletionEvent,
  type ShownCompletion,
} from "../../shared/schema/completions.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type ShownReport } from "../../shared/schema/reports.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownTalk } from "../../shared/schema/talks.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { type ShownRun, type StepId } from "../../shared/schema/workflows.ts";
import { screenshotsOf } from "../../shared/screenshots.ts";
import { below } from "../../shared/stacks.ts";
import { talkJob, talkOfTask, talkOfWork } from "../../shared/talks.ts";
import {
  agentsOf,
  botsAt,
  finalAnswer,
  handlesConflicts,
  mergerOf,
  pullMerged,
  runLabel,
  stepState,
  workflowOf,
} from "../../shared/workflows.ts";
import { answersOf, askedByDesigner, askedText, blocksOf } from "./blocked.ts";
import { designEvents } from "./designs.ts";
import { type Asker } from "./drafts.ts";
import {
  codePlaces,
  emptyLabel,
  reviewLabel,
  unresolvedLabel,
} from "./labels.ts";
import { type LineId } from "./navigation.ts";
import { overlapLabel, overlapsOf } from "./overlaps.ts";
import {
  isStep,
  plansAfter,
  plansOf,
  planSummary,
  stepsOf,
  type Planned,
} from "./planned.ts";
import {
  agentEntry,
  asksPermission,
  byProgress,
  conflictsRemain,
  designEntry,
  designOf,
  events,
  findingOf,
  fixOf,
  isApproved,
  key,
  permissionLabel,
  planEntry,
  planStatus,
  prEntry,
  pullUrls,
  queue,
  resultEntry,
  runEntry,
  runOf,
  since,
  stateLabel,
  taskEntry,
  taskState,
  toolProblem,
  toolsProblem,
  unhandled,
  unhandledLabel,
  worksBeside,
  type Entry,
  type QueueItem,
  type TaskState,
} from "./work.ts";

// Where a piece of work is, what it needs from the owner and what its screen says about it.
// No component decides any of this.

// A task that needs no pull request has "work", "final" and "completed". Work that stays on
// this Mac has "ended" in place of "merged", and no "pull".
export type PartId =
  | "code"
  | "pull"
  | "review"
  | "final"
  | "merged"
  | "ended"
  | "work"
  | "completed";

// "you" is where the owner has something to do.
export type PartState = "done" | "now" | "you" | "later";

export type Part = { id: PartId; state: PartState };

// Everything that is known about one piece of work. Without `taskId`, it is a repair or the
// rules of a project.
export type Subject = {
  taskId?: string;
  // Absent when the lists do not have it.
  task?: Task;
  // The one that holds its costs and its results.
  project?: DuckyProject;
  run?: ShownRun;
  design?: ShownDesign;
  // How its last agent without a pull request ended.
  completion?: ShownCompletion;
  // The results before it, the latest first.
  earlier: ShownCompletion[];
  agents: Agent[];
  // Its conversation with the Chief of Staff, and the agent of it. It is none of `agents`,
  // because it does no work on the task.
  talk?: ShownTalk;
  talker?: Agent;
  prs: PR[];
  plans: Planned[];
  // The launches without an agent.
  missing: Assignment[];
  // What the page shows: a project, or the overview.
  view: Snapshot;
  // Only this one has the workflows, the plans, the bots and the designs.
  overview: Snapshot;
  busy: Set<string>;
};

// What the card is about.
export type Now =
  | { kind: "design"; design: ShownDesign }
  | { kind: "result"; completion: ShownCompletion }
  | { kind: "run"; run: ShownRun }
  | { kind: "plan"; plan: Planned }
  | { kind: "agent"; agent: Agent }
  | { kind: "pull"; pr: PR }
  // Work without a workflow.
  | { kind: "agents"; agents: Agent[] }
  // A source does not answer, so nobody can say "Ready".
  | { kind: "unread"; reason: string }
  | { kind: "completed" }
  | { kind: "start"; state?: TaskState };

// Something that needs the owner, with the words of the list.
export type Need = Pick<QueueItem, "reason" | "tone"> & {
  id: string;
  now: Now;
};

export type Words = {
  label: string;
  tone: string;
  text?: string;
  since?: string;
};

export type Line = { id: LineId; result: string; tone?: string };

const sameUrl = (a: string, b?: string) => a.toLowerCase() === b?.toLowerCase();

// Only a workflow, a design or a result can be about a task that no list has.
export function subjectOf(
  about:
    | { task: Task }
    | { run: ShownRun }
    | { design: ShownDesign }
    | { completion: ShownCompletion },
  from: Pick<Subject, "view" | "overview" | "busy" | "project"> & {
    pulls: PR[];
  },
): Subject {
  const { overview, pulls, view } = from;
  const own = "run" in about ? about.run : undefined;
  const drawn = "design" in about ? about.design : undefined;
  const ended = "completion" in about ? about.completion : undefined;
  const taskId =
    "task" in about ? about.task.id : (own ?? drawn ?? ended)!.taskId;
  const task =
    "task" in about ? about.task : view.tasks.find((t) => t.id === taskId);
  const run = own ?? (taskId ? runOf(taskId, overview) : undefined);
  const ids = run && agentsOf(run, overview.assignments);
  const agents = view.agents.filter((a) =>
    taskId
      ? taskIds(a, view).includes(taskId)
      : ids?.has(a.id) && a.talk === undefined,
  );
  const talk = taskId
    ? talkOfTask(overview.talks, taskId)
    : run && talkOfWork(overview.talks, run.id);
  // The final checks are messages in it, so these launches are no other agents.
  const talks = new Set(
    (view.assignments ?? []).flatMap((a) =>
      a.profile === talkJob ? [a.requestId, a.agentId] : [],
    ),
  );
  const results = (overview.completions ?? [])
    .filter((c) => c.taskId === taskId)
    .toReversed();
  const completion = ended ?? results.at(0);
  const plans = task
    ? [
        ...plansOf(task, agents, overview, pulls),
        ...stepsOf(task, agents, overview),
      ]
    : [];
  return {
    ...{ taskId, task, run, agents, plans, view, overview },
    ...{ busy: from.busy, project: from.project, talk },
    talker: talk && overview.agents.find((a) => a.id === talk.agentId),
    design: drawn ?? (taskId ? designOf(taskId, overview) : undefined),
    completion,
    earlier: results.filter((c) => c.id !== completion?.id),
    prs: taskId
      ? taskPRs(taskId, view)
      : pulls.filter((p) => sameUrl(p.url, run?.pull?.url)),
    missing: (view.assignments ?? []).filter(
      (a) =>
        !!taskId &&
        a.taskId === taskId &&
        !talks.has(a.requestId) &&
        !(a.agentId && talks.has(a.agentId)) &&
        !agents.some(({ id }) => id === a.agentId) &&
        // Its plan says more about a start that is not confirmed.
        !plans.some((p) => p.id === a.requestId),
    ),
  };
}

// The same key as the entry of the list, so that a card is found again after a refresh.
export function idOf(now: Now): string {
  switch (now.kind) {
    case "design":
      return key(designEntry(now.design));
    case "result":
      return key(resultEntry(now.completion));
    case "run":
      return key(runEntry(now.run));
    case "plan":
      return isStep(now.plan)
        ? "Step:" + now.plan.id
        : key(planEntry(now.plan));
    case "agent":
      return key(agentEntry(now.agent));
    case "pull":
      return key(prEntry(now.pr));
    default:
      return now.kind;
  }
}

// Changes when the owner has to read the card again. A text that the owner is writing
// belongs to one of these.
export function versionOf(now: Now): string {
  const id = idOf(now);
  if (now.kind === "result") return `${id} ${now.completion.events.length}`;
  if (now.kind === "design") {
    const block = askedByDesigner(now.design)?.block;
    const { label } = designLabel(now.design);
    return [id, label, block?.id, block?.events.length].join(" ");
  }
  if (now.kind !== "run") return id;
  const { run } = now;
  const last = lastCheck(run);
  const block = askingBlock(run)?.block;
  return [
    ...[id, runLabel(run).label, last?.requestId, last?.events.length],
    ...[block?.id, block?.events.length],
  ].join(" ");
}

// Its pull request is merged, or its work stays on this Mac and is done.
export const isLanded = (run: ShownRun) =>
  !!mergerOf(run) ||
  !!run.local?.done ||
  (run.state.kind === "stopped" && run.state.reason === pullMerged);

// The owner took it away, or a new one or a new design took its place.
const live = ({ design, run }: Subject) =>
  run && (isLanded(run) || !(run.dismissed || (design && isOpen(design))))
    ? run
    : undefined;

// The result of a task that is not completed. The work of another agent goes first.
const pendingResult = ({ completion, overview }: Subject) =>
  completion && !hasEnded(completion) && !worksBeside(completion, overview)
    ? completion
    : undefined;

// The work that the owner writes for. An open design took the place of the earlier workflow.
const workAsker = (
  now: Now,
  { design, run }: Pick<Subject, "design" | "run">,
): Asker | undefined =>
  now.kind !== "run" && design && isOpen(design) ? design : run;

// What the owner writes in the card is for.
export const askerOf = (
  now: Now,
  subject: Pick<Subject, "design" | "run">,
): Asker | undefined =>
  now.kind === "result" ? now.completion : workAsker(now, subject);

// Everything here that can have a text that was not sent.
export const askersOf = (
  now: Now,
  subject: Pick<Subject, "completion" | "design" | "run">,
) =>
  [workAsker(now, subject), subject.completion].filter(
    (asker) => asker !== undefined,
  );

// What an item of the list is about, if it is a part of this work.
function cardsOf({ kind, value }: Entry, subject: Subject): Now[] {
  const { agents, overview, plans, prs, run, talker, taskId } = subject;
  const design = subject.design;
  const isOwn = (item: { id: string; taskId?: string }, own?: { id: string }) =>
    item.id === own?.id || (!!taskId && item.taskId === taskId);
  switch (kind) {
    case "Agent": {
      const agent = [...agents, talker].find((a) => a?.id === value.id);
      return agent ? [{ kind: "agent", agent }] : [];
    }
    case "PR": {
      const pr = prs.find((p) => sameUrl(p.url, value.url));
      return pr ? [{ kind: "pull", pr }] : [];
    }
    case "Task":
      // The list says it once for all of them.
      return value.id === taskId
        ? prs
            .filter(
              (p) => conflictsRemain(p, overview) || unhandled(p, overview),
            )
            .map((pr) => ({ kind: "pull", pr }))
        : [];
    case "Design":
      return isOwn(value, design) ? [{ kind: "design", design: value }] : [];
    case "Result":
      return isOwn(value, subject.completion)
        ? [{ kind: "result", completion: value }]
        : [];
    case "Workflow":
      return isOwn(value, run) ? [{ kind: "run", run: value }] : [];
    case "Plan":
      return plans
        .filter((p) => p.id === value.id)
        .map((plan) => ({ kind: "plan", plan }));
    case "Roadmap":
      return plans
        .filter(
          (p) =>
            isStep(p) &&
            p.roadmap.id === value.id &&
            p.state.kind !== "waiting",
        )
        .map((plan) => ({ kind: "plan", plan }));
    default:
      return [];
  }
}

// What needs the owner, in the order of the list. The same item is there once, with all
// its reasons.
function needsOf(subject: Subject): Need[] {
  const needs = new Map<string, Need>();
  for (const { entry, reason, tone } of queue(subject.view, subject.overview))
    for (const now of cardsOf(entry, subject)) {
      const id = idOf(now);
      const old = needs.get(id);
      const reasons = [
        ...(old?.reason.split(" · ") ?? []),
        ...reason.split(" · "),
      ];
      needs.set(
        id,
        old
          ? {
              ...old,
              reason: [...new Set(reasons)].join(" · "),
              tone: tone === "failed" ? tone : old.tone,
            }
          : { id, now, reason, tone },
      );
    }
  return [...needs.values()];
}

// A workflow that no list names any more, although the owner can still answer it, merge it
// or resume it.
function dismissedOf(subject: Subject, needs: Need[]): Need[] {
  const run = live(subject);
  if (!run || run.state.kind === "waiting") return [];
  const now: Now = { kind: "run", run };
  const { label: reason, tone } = runLabel(run);
  return isLanded(run) || needs.some((n) => n.id === idOf(now))
    ? []
    : [{ id: idOf(now), now, reason, tone }];
}

const starting = ({ missing }: Subject) =>
  missing.filter((a) => a.status === "pending" || a.status === "uncertain");

// Without a workflow that is merged and what it did, because other work can follow it.
function afterMerge(subject: Subject): Subject {
  const run = live(subject);
  if (!run || !isLanded(run)) return subject;
  const ids = agentsOf(run, subject.overview.assignments);
  return {
    ...{ ...subject, run: undefined },
    agents: subject.agents.filter((a) => !ids.has(a.id)),
    prs: subject.prs.filter((p) => !sameUrl(p.url, run.pull?.url)),
  };
}

// A project without a code service has no pull request that could be missing.
const unreadPulls = ({ project, view }: Subject) =>
  project && !hasCode(project) ? undefined : pullsProblem(view.errors);

// What goes on, or where the work is, when nothing needs the owner.
function restOf(subject: Subject): Now {
  const { agents, busy, design, plans, prs, task, view } = subject;
  const run = live(subject);
  if (run && isLanded(run)) {
    const next = restOf(afterMerge(subject));
    const goesOn =
      next.kind === "agents"
        ? next.agents.some((a) => progressOf(a).kind === "working") ||
          starting(subject).length > 0
        : ["design", "plan", "pull"].includes(next.kind);
    return goesOn ? next : { kind: "run", run };
  }
  if (task?.completed && !prs.length) return { kind: "completed" };
  if (design && isOpen(design)) return { kind: "design", design };
  // It speaks for its agent, and for a workflow that has nothing left.
  const completion = pendingResult(subject);
  if (completion) return { kind: "result", completion };
  if (run) return { kind: "run", run };
  const { left } = byProgress(agents);
  if (
    left.some((a) => progressOf(a).kind === "working") ||
    starting(subject).length
  )
    return { kind: "agents", agents: left };
  if (plans.length) return { kind: "plan", plan: plans[0] };
  if (prs.length) return { kind: "pull", pr: prs[0] };
  if (left.length) return { kind: "agents", agents: left };
  if (!task) {
    if (subject.run) return { kind: "run", run: subject.run };
    if (design) return { kind: "design", design };
    if (subject.completion)
      return { kind: "result", completion: subject.completion };
  }
  const state = task && taskState(task, view, busy);
  const reason = toolsProblem(view.errors) ?? unreadPulls(subject);
  return !state && reason
    ? { kind: "unread", reason }
    : { kind: "start", state };
}

const counted = (count: number, name: string) =>
  `${count} ${name}${count === 1 ? "" : "s"}`;

function pullWords(pr: PR, { overview, view }: Subject): Words {
  const at = { since: pr.updatedAt };
  if (fixOf(pr, overview)?.state === "fixing")
    return { label: "Fixing conflicts", tone: "running", ...at };
  if (findingOf(pr, overview)?.sent?.state === "working")
    return { label: "Fixing the findings", tone: "running", ...at };
  if (pr.draft) return { label: "Draft", tone: "idle", ...at };
  if (pr.ci === "pending")
    return { label: "CI is running", tone: "running", ...at };
  const text = mergeRefusal(pr, below(pr, view.prs)) ?? undefined;
  return { label: "Pull request open", tone: "blue", text, ...at };
}

// When Ducky last gave this work to an agent. Undefined for one that it did not start.
const startOf = ({ id }: Agent, { overview, taskId }: Subject) =>
  (overview.assignments ?? [])
    .filter((a) => a.agentId === id && a.taskId === taskId)
    .map((a) => a.createdAt)
    .sort()
    .at(-1);

function agentsWords(subject: Subject): Words {
  const { agents, missing } = subject;
  const working = agents.filter((a) => progressOf(a).kind === "working");
  if (working.length)
    return {
      label:
        working.length === 1
          ? "1 agent is working"
          : `${working.length} agents are working`,
      tone: "running",
      since: working
        .flatMap((a) => startOf(a, subject) ?? [])
        .sort()
        .at(0),
    };
  const [start] = missing.filter((a) =>
    ["pending", "uncertain"].includes(a.status),
  );
  if (start)
    return start.status === "pending"
      ? { label: "An agent is starting", tone: "running" }
      : {
          label: "An agent may have started",
          tone: "waiting",
          text: "Check its tool before you start another one.",
        };
  const [agent] = byProgress(agents).left;
  return {
    label: progressLabel(agent),
    tone: progressTone(agent),
    since: agent.updatedAt,
  };
}

export function runWords(run: ShownRun, { plans }: Snapshot): Words {
  const { createdAt, state } = run;
  const last = lastCheck(run);
  const { detail, label, tone } = runLabel(run);
  const asking = askingBlock(run);
  if (run.local?.done)
    return { label, tone, text: detail, since: run.local.done.at };
  if (isLanded(run)) {
    const event = last && checkState(last);
    return {
      ...(mergerOf(run)
        ? { label, tone, text: detail }
        : { label: "Merged", tone: "passed" }),
      since: event && "at" in event ? event.at : "at" in state ? state.at : "",
    };
  }
  return {
    ...{ label, tone },
    // The notes of the card say it, with the way to go on.
    text:
      plans?.paused && detail === pausedNote
        ? undefined
        : ((asking && askedText(asking)) ?? detail),
    since:
      "at" in state
        ? state.at
        : asking
          ? asking.block.at
          : state.kind === "waiting" && state.step === "code"
            ? createdAt
            : undefined,
  };
}

// A tool that does not answer, so the card has what Ducky knew before.
function silenceOf(now: Now, subject: Subject) {
  const { overview } = subject;
  const tools =
    now.kind === "agent"
      ? [now.agent.orchestrator]
      : now.kind === "design"
        ? now.design.state.kind === "working"
          ? [now.design.designer.orchestrator]
          : []
        : now.kind === "agents" ||
            (now.kind === "run" && now.run.state.kind === "waiting")
          ? byProgress(subject.agents).left.map((a) => a.orchestrator)
          : [];
  return tools.flatMap((tool) => toolProblem(tool, overview) ?? []).at(0);
}

export const completedBy = {
  ducky: "Ducky completed it, after the final check of its result.",
  you: "You completed it, after its result.",
  elsewhere: "It was completed on its own page.",
};

// What the card says first. The labels are the ones of the list.
function wordsOf(now: Now, subject: Subject, need?: Need): Words {
  switch (now.kind) {
    case "design": {
      const { state } = now.design;
      const { detail, label, tone } = designLabel(now.design);
      const asking = askedByDesigner(now.design);
      return {
        ...{ label, tone, text: (asking && askedText(asking)) ?? detail },
        since: "at" in state ? state.at : asking?.block.at,
      };
    }
    case "result": {
      const { completion } = now;
      const { label, reason, tone } = describeCompletion(completion);
      const last = completion.events.at(-1);
      return {
        ...{ label, tone, since: last?.at },
        text: last?.kind === "completed" ? completedBy[last.by] : reason,
      };
    }
    case "run":
      return runWords(now.run, subject.overview);
    case "plan": {
      const { label } = planSummary(now.plan, subject.overview);
      const paused = !!subject.overview.plans?.paused;
      return { label, tone: planStatus(now.plan, paused).tone };
    }
    case "agent": {
      if (asksPermission(now.agent))
        return {
          ...{ label: permissionLabel, tone: "waiting" },
          since: now.agent.updatedAt,
        };
      const progress = progressOf(now.agent);
      return {
        label: progressLabel(now.agent),
        tone: progressTone(now.agent),
        text: "note" in progress ? progress.note : undefined,
        since: now.agent.updatedAt,
      };
    }
    case "pull": {
      const { pr } = now;
      return need
        ? {
            ...{ label: need.reason, tone: need.tone, since: pr.updatedAt },
            text: isApproved(pr)
              ? pr.ci
                ? "It is approved, CI passed and it has no conflict."
                : "It is approved and it has no conflict."
              : undefined,
          }
        : pullWords(pr, subject);
    }
    case "agents":
      return agentsWords(subject);
    case "unread":
      return { label: "Not known", tone: "waiting", text: now.reason };
    case "completed": {
      const last = subject.completion?.events.at(-1);
      return {
        ...{ label: "Completed", tone: "passed" },
        ...(last?.kind === "completed" && {
          text: completedBy[last.by],
          since: last.at,
        }),
      };
    }
    case "start":
      return now.state
        ? {
            label: stateLabel(now.state),
            tone: now.state.kind === "ready" ? "passed" : "waiting",
            text:
              now.state.kind === "ready"
                ? "No agent works on it and nothing blocks it."
                : undefined,
          }
        : {
            label: "Open",
            tone: "idle",
            text: subject.task?.relations
              ? "Ducky cannot tell if somebody already works on it."
              : "Ducky could not read which tasks block it.",
          };
  }
}

const partOf: Record<StepId, PartId> = {
  code: "code",
  commit: "code",
  open: "pull",
  conflicts: "pull",
  review: "review",
  fix: "review",
  final: "final",
};

// The owner can take the question away with Dismiss.
const asks = (run: ShownRun) => !run.seen && finalAnswer(run)?.kind === "asks";

export const isOver = (review?: string) =>
  !!review && !["waiting", "working"].includes(review);

// What became of a step, for the path, for the number of steps that are done and for the
// list of the steps.
export function stepOf(
  run: ShownRun,
  { id, review }: ShownRun["steps"][number],
) {
  if (id === "final" && mergerOf(run)) return "done";
  if (id === "final" && asks(run)) return "asks";
  const block = askingBlock(run)?.block;
  if (block && placeOf(block, !!run.local) === id) return "asks";
  // Whatever became of the task.
  if (review === "skipped") return "skipped";
  if (review === "waiting" && run.state.kind === "stopped") return "next";
  const became = stepState(run, id);
  // Several reviewers work at once, so each one has its own state. The one that finished
  // stays so when the work goes back to an earlier step.
  return review &&
    (["now", "stopped"].includes(became) ||
      (became === "next" && review === "done"))
    ? (`review-${review}` as const)
    : became;
}

const isDone = (run: ShownRun, step: ShownRun["steps"][number]) =>
  ["done", "skipped", "review-done"].includes(stepOf(run, step));

// The parts in the order of its steps, because a review in Ducky comes before the pull
// request.
function runPath(run: ShownRun): Part[] {
  const { local, state, steps } = run;
  const end: PartId = local?.stays ? "ended" : "merged";
  const ids: PartId[] = [...new Set([...steps.map((s) => partOf[s.id]), end])];
  if (isLanded(run)) return ids.map((id) => ({ id, state: "done" }));
  const at =
    state.kind !== "ready" ? partOf[state.step] : asks(run) ? "final" : end;
  return ids.map((id) => ({
    id,
    state:
      id === at
        ? "now"
        : id !== end &&
            steps.every((s) => partOf[s.id] !== id || isDone(run, s))
          ? "done"
          : "later",
  }));
}

// A task that needs no pull request has a path of its own.
function resultPath(completion: ShownCompletion): Part[] {
  const ids = ["work", "final", "completed"] as const;
  const state = completionState(completion);
  const at =
    completion.unread ||
    ["working", "sent", "back", "question", "silent"].includes(state.kind)
      ? 0
      : ["complete", "approved", "closing"].includes(state.kind)
        ? 2
        : state.kind === "completed"
          ? 3
          : state.kind === "kept"
            ? 2
            : 1;
  // Nothing happens before the day that it waits for.
  const rests = state.kind === "kept" && !isDue(state);
  return ids.map((id, i) => ({
    id,
    state: i < at ? "done" : i === at && !rests ? "now" : "later",
  }));
}

// Without a workflow, only its agents and its pull requests say it.
function plainPath(subject: Subject, now: Now): Part[] {
  const { agents, overview, plans, project, prs, view } = subject;
  const stays = !!project && !hasCode(project);
  const planned = plans.find((p) => !isStep(p));
  const asked = planned && !isStep(planned) && planned.request.workflow;
  const saved =
    project && workflowOf(overview.workflows?.saved, project.sourceId);
  // The code comes after its design.
  const started =
    now.kind !== "design" && (agents.length > 0 || prs.length > 0);
  // Once it started, the workflow of the project has no part in it.
  const on = !started && saved?.on ? saved : undefined;
  const place = overview.workflows?.places?.find(
    (p) => p.sourceId === project?.sourceId,
  );
  const next = asked
    ? { local: !!asked.local, review: !!asked.review, final: !!asked.final }
    : on
      ? {
          local: place?.in === "ducky",
          review: botsAt("review", on, overview.bots).length > 0,
          final: botsAt("final", on, overview.bots).length > 0,
        }
      : { local: false, review: !stays, final: false };
  const review: PartId[] = next.review ? ["review"] : [];
  const pull: PartId[] = stays ? [] : ["pull"];
  const ids: PartId[] = [
    "code",
    ...(next.local ? [...review, ...pull] : [...pull, ...review]),
    ...(next.final ? ["final" as const] : []),
    stays ? "ended" : "merged",
  ];
  const pr = now.kind === "pull" ? now.pr : prs[0];
  const at: PartId | undefined =
    now.kind === "design"
      ? undefined
      : pr
        ? pr.draft || pr.conflicts || pr.ci === "failed" || pr.ci === "pending"
          ? "pull"
          : mergeRefusal(pr, below(pr, view.prs))
            ? "review"
            : "merged"
        : now.kind === "start" || !(agents.length || starting(subject).length)
          ? undefined
          : "code";
  const index = at ? Math.max(0, ids.indexOf(at)) : -1;
  return ids.map((id, i) => ({
    id,
    state: i < index ? "done" : i === index ? "now" : "later",
  }));
}

// Where a need is. Undefined for the part where the work is.
function placeOfNeed(now: Now, subject: Subject): PartId | undefined {
  switch (now.kind) {
    case "run": {
      const block = askingBlock(now.run)?.block;
      return block && partOf[placeOf(block, !!now.run.local)];
    }
    case "agent":
      return progressOf(now.agent).kind === "not-pushed" ? "pull" : undefined;
    case "pull": {
      const { view } = subject;
      const { pr } = now;
      return pr.ci === "failed" || pr.conflicts
        ? "pull"
        : mergeRefusal(pr, below(pr, view.prs))
          ? "review"
          : "merged";
    }
    default:
      return;
  }
}

// Undefined when Ducky would have to guess.
function pathOf(all: Subject, now: Now, need?: Need): Part[] | undefined {
  const rest = afterMerge(all);
  const isNew =
    now.kind === "agent"
      ? rest.agents.includes(now.agent)
      : now.kind === "pull"
        ? rest.prs.includes(now.pr)
        : now.kind !== "run";
  const subject = isNew ? rest : all;
  const run = live(subject);
  const { completion } = subject;
  if (
    now.kind === "completed" &&
    completion?.events.at(-1)?.kind === "completed"
  )
    return resultPath(completion);
  if (!run && (subject.task?.completed || now.kind === "unread")) return;
  // Its pull request is not open any more, and nobody knows if it was merged.
  const { agents, prs } = subject;
  if (
    !run &&
    !prs.length &&
    ["agents", "start"].includes(now.kind) &&
    agents.some((a) => a.prNumber) &&
    !agents.some((a) => progressOf(a).kind === "working") &&
    !starting(subject).length
  )
    return;
  const parts =
    now.kind === "result"
      ? resultPath(now.completion)
      : run
        ? runPath(run)
        : plainPath(subject, now);
  // What is left to try after a merge changes nothing about the merge.
  if (!need || (run && isLanded(run))) return parts;
  const at = parts.find((p) => p.state === "now")?.id;
  const wanted = placeOfNeed(now, subject);
  const place = parts.some((p) => p.id === wanted)
    ? wanted
    : (at ?? parts[0].id);
  return parts.map(({ id, state }) => ({
    id,
    state:
      id === place
        ? "you"
        : // Only one of them is where the owner looks.
          state === "now" && run?.state.kind !== "waiting"
          ? "later"
          : state,
  }));
}

// What matters first at each part.
const order: Record<
  Exclude<PartId, "ended" | "work" | "completed">,
  LineId[]
> = {
  code: [
    ...([
      "decisions",
      "reports",
      "design",
      "agents",
      "steps",
      "tasks",
    ] as const),
    ...(["overlaps", "pulls", "comments", "screens"] as const),
    ...(["costs", "history"] as const),
  ],
  pull: [
    ...([
      "decisions",
      "reports",
      "pulls",
      "overlaps",
      "comments",
      "agents",
    ] as const),
    ...(["steps", "screens", "design", "tasks"] as const),
    ...(["costs", "history"] as const),
  ],
  review: [
    ...([
      "comments",
      "decisions",
      "reports",
      "pulls",
      "steps",
      "agents",
    ] as const),
    ...(["screens", "overlaps", "design", "tasks"] as const),
    ...(["costs", "history"] as const),
  ],
  final: [
    ...([
      "decisions",
      "reports",
      "comments",
      "screens",
      "pulls",
      "overlaps",
    ] as const),
    ...(["steps", "agents", "tasks", "design"] as const),
    ...(["costs", "history"] as const),
  ],
  merged: [
    ...([
      "costs",
      "decisions",
      "reports",
      "screens",
      "tasks",
      "comments",
    ] as const),
    ...(["pulls", "steps", "agents", "overlaps"] as const),
    ...(["design", "history"] as const),
  ],
};

const joined = (parts: (string | false | undefined)[]) =>
  [...new Set(parts.filter((p) => !!p))].join(" · ");

type Said = Omit<Line, "id"> | undefined;

function decisionsLine(subject: Subject, unsent: boolean): Said {
  const { completion, earlier, run, talk } = subject;
  const checks = run?.checks ?? [];
  const blocks = blocksOf(subject);
  if (unsent) return { result: "Text that was not sent", tone: "waiting" };
  const asked = talk?.actions.length ?? 0;
  const ends = [...(completion ? [completion] : []), ...earlier].flatMap(
    (c) => c.events,
  );
  const times = (kind: CompletionEvent["kind"]) =>
    ends.filter((e) => e.kind === kind).length;
  const results = times("finished");
  const questions = times("question");
  const looks = times("judged");
  if (!checks.length && !blocks.length && !asked && !ends.length) return;
  const made = lastCheck({ checks })?.answer?.decisions?.length ?? 0;
  const alone = answersOf(blocks);
  return {
    result: joined([
      !!results && counted(results, "result"),
      !!looks && counted(looks, "check") + " of it",
      !!questions && counted(questions, "question") + " of its agent",
      !!ends.length && !results && !questions && "No result",
      !!made && counted(made, "decision"),
      !!checks.length && counted(checks.length, "final check"),
      !!alone && counted(alone, "answer") + " to an agent",
      !!blocks.length && !alone && "An agent stopped early",
      !!asked && counted(asked, "request") + " in the conversation",
    ]),
  };
}

function reportsLine({ run }: Subject): Said {
  const { reports = [] } = run ?? {};
  if (!reports.length) return;
  const having = (state: ShownReport["state"]) =>
    reports.filter((r) => r.state === state).length;
  const [partly, unchecked] = [having("partly"), having("unchecked")];
  const missing = having("missing");
  const sent = reports.length - missing;
  return {
    result: joined([
      !!sent && counted(sent, "report"),
      !!partly && `${partly} not all checked`,
      !!unchecked && `${unchecked} with nothing checked`,
      !!missing && `${missing} without a report`,
    ]),
  };
}

// The commit that the work has now, if the page knows it.
export const lastCommitOf = ({ prs, run }: Subject) => {
  const { checks, local, pull } = run ?? {};
  const pr = prs.find((p) => p.url.toLowerCase() === pull?.url.toLowerCase());
  if (pr?.headRefOid) return pr.headRefOid;
  // Without an open pull request, the last check knows it. After a message to an agent or a
  // new commit, only the next check does.
  const check = checks?.at(-1);
  if (check)
    return check.events.some((e) => e.kind === "sent" || e.kind === "outdated")
      ? undefined
      : check.head;
  return pull || local?.sends.length ? undefined : local?.commit;
};

function commentsLine({ overview, prs, run }: Subject): Said {
  const { local, steps = [] } = run ?? {};
  const reviewed = steps.some((s) => s.review === "done");
  const ended = steps.some((s) => isOver(s.review) && s.review !== "skipped");
  const parts = [
    ...(local && (local.found || ended)
      ? [
          local.found
            ? counted(local.found, "finding")
            : reviewed
              ? "Nothing found"
              : "No review yet",
          !!local.open && `${local.open} without an answer`,
          !!local.secrets && counted(local.secrets, "secret") + " to replace",
        ]
      : []),
    ...prs.flatMap((pr) => {
      const finding = findingOf(pr, overview);
      const state = finding?.sent?.state;
      return [
        state === "nothing" && unhandledLabel,
        state === "working" && "Fixing the findings",
        state === "uncertain" && "Not confirmed",
        !!finding?.open.length &&
          counted(finding.open.length, "robot comment") + " open",
        finding && !finding.open.length && "Robot comments resolved",
        !!pr.unresolved && unresolvedLabel(pr),
      ];
    }),
  ];
  const result = joined(parts);
  if (!result) return;
  const waits =
    !!local?.open ||
    !!local?.secrets ||
    prs.some((pr) => unhandled(pr, overview));
  return { result, tone: waits ? "waiting" : undefined };
}

export const screensOf = ({ overview, run, taskId, view }: Subject) =>
  taskId
    ? pullUrls(taskId, view, overview)
    : [run?.pull?.url].filter((url) => url !== undefined);

function screensLine(subject: Subject): Said {
  const all = screensOf(subject).flatMap(
    (url) => screenshotsOf(url, subject.overview) ?? [],
  );
  if (!all.length) return;
  const count = all
    .flatMap((s) => s.pairs)
    .flatMap((p) => [p.before, p.after].filter(Boolean)).length;
  return {
    result: joined([
      count ? counted(count, "image") : "No image",
      all.some((s) => s.outdated) && "From an earlier commit",
    ]),
  };
}

function stepsLine(subject: Subject): Said {
  const { overview, run } = subject;
  if (!run) return;
  const { label, tone } = runWords(run, overview);
  const done = run.steps.filter((s) => isDone(run, s)).length;
  return {
    result: joined([label, `${done} of ${run.steps.length} done`]),
    tone: live(subject) ? tone : undefined,
  };
}

function agentsLine({ agents, missing, overview, plans }: Subject): Said {
  if (!agents.length && !missing.length && !plans.length) return;
  const { left, finished } = byProgress(agents);
  const names = [
    ...left.map(progressLabel),
    ...missing.map((a) =>
      a.status === "failed"
        ? "Did not start"
        : a.status === "pending"
          ? "Starting"
          : a.status === "started"
            ? "Unavailable"
            : "Unconfirmed",
    ),
    ...plans.map((p) => planSummary(p, overview).label),
    ...finished.map(() => "Finished"),
  ];
  return {
    result: [...new Set(names)]
      .map((name) => {
        const count = names.filter((n) => n === name).length;
        return count > 1 ? `${name} (${count})` : name;
      })
      .join(" · "),
    tone: missing.some((a) => a.status === "failed")
      ? "failed"
      : left.some(needsOwner) ||
          missing.some((a) => a.status === "uncertain") ||
          plans.some((p) => p.state.kind !== "waiting")
        ? "waiting"
        : left.some((a) => progressOf(a).kind === "working")
          ? "running"
          : undefined,
  };
}

function pullsLine(subject: Subject): Said {
  const { overview, prs, run, view } = subject;
  const unread = unreadPulls(subject);
  const { pull } = run ?? {};
  if (!prs.length && !pull && !unread) return;
  const stuck = prs.filter((p) => p.conflicts);
  const states = stuck.map((p) =>
    fixOf(p, overview)?.state === "fixing"
      ? "Fixing conflicts"
      : handlesConflicts(p, overview)
        ? "Its workflow fixes the conflicts"
        : "Conflicts",
  );
  const [first] = prs;
  const ended =
    !prs.length &&
    pull &&
    `#${pull.number}` + (run && isLanded(run) ? " merged" : "");
  return {
    result: joined([
      ...(prs.length === 1
        ? [
            `#${first.number}`,
            ...states,
            first.ci && "CI " + first.ci,
            first.draft ? "Draft" : reviewLabel[first.review],
          ]
        : prs.length
          ? [
              prs.length + " open",
              ...states,
              prs.some((p) => p.ci === "failed") && "CI failed",
            ]
          : [ended]),
      unread && emptyLabel("", view, ...codePlaces()).replace(/\.$/, ""),
    ]),
    tone:
      unread || prs.some((p) => p.ci === "failed")
        ? "failed"
        : states.includes("Conflicts")
          ? "waiting"
          : undefined,
  };
}

// The work whose files can be the same as those of others.
export const workOf = ({ prs, task }: Subject) =>
  task ? taskEntry(task) : prs[0] && prEntry(prs[0]);

function overlapsLine(subject: Subject): Said {
  const entry = workOf(subject);
  const all = entry ? overlapsOf(entry, subject.view) : [];
  if (!all.length) return;
  const label = overlapLabel(entry!, subject.view);
  // It never needs the owner, so it has the color of a fact.
  if (label) return { result: label, tone: "blue" };
  return {
    result: all.some((o) => o.result.kind === "failed")
      ? "Not compared"
      : "No conflict",
  };
}

// Its parent and its subtasks.
export const familyOf = ({ task, view }: Subject) =>
  task
    ? view.tasks.filter((t) => t.parentId === task.id || t.id === task.parentId)
    : [];

function tasksLine(subject: Subject): Said {
  const { busy, overview, task, view } = subject;
  if (!task) return;
  const { blockedBy, blocking } = task.relations ?? {};
  const state = taskState(task, view, busy);
  const blocked = state?.kind === "blocked" ? state.count : 0;
  const all = [blockedBy, blocking].reduce(
    (sum, r) => sum + (r ? r.tasks.length + r.unchecked : 0),
    familyOf(subject).length,
  );
  const after = plansAfter(taskEntry(task), overview).length;
  const others = all - blocked;
  const result = joined([
    !!blocked && stateLabel(state!),
    !!others && (blocked ? `${others} more` : counted(others, "linked task")),
    !!after &&
      (after === 1 ? "1 agent starts" : `${after} agents start`) + " after it",
  ]);
  return result ? { result, tone: blocked ? "waiting" : undefined } : undefined;
}

function costsLine(subject: Subject): Said {
  const { agents, missing, project, prs, run, task } = subject;
  if (!project || !task) return;
  const started =
    agents.length || missing.length || prs.length || run || task.completed;
  return {
    result: started
      ? "What it used, and what came back"
      : "No agent to count yet",
  };
}

export const historyOf = ({ agents, prs, view }: Subject) =>
  events({ ...view, agents, prs });

function historyLine(subject: Subject): Said {
  const { design } = subject;
  const [last] = [
    ...historyOf(subject).slice(0, 1),
    ...(design ? designEvents(design).slice(0, 1) : []),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return last && { result: `Last change ${since(last.at)}` };
}

function designLine({ design }: Subject): Said {
  if (!design) return;
  const { label, tone } = designLabel(design);
  return { result: label, tone };
}

// Only the lines that have something to say, in the order of the stage.
function linesOf(
  subject: Subject,
  now: Now,
  path: Part[] | undefined,
  unsent: boolean,
): Line[] {
  // The card says all of it.
  const plans = subject.plans.filter(
    (p) => now.kind !== "plan" || p.id !== now.plan.id,
  );
  const said: Record<LineId, Said> = {
    design: designLine(subject),
    decisions: decisionsLine(subject, unsent),
    reports: reportsLine(subject),
    comments: commentsLine(subject),
    screens: screensLine(subject),
    steps: stepsLine(subject),
    agents: agentsLine({ ...subject, plans }),
    pulls: pullsLine(subject),
    overlaps: overlapsLine(subject),
    tasks: tasksLine(subject),
    costs: costsLine(subject),
    history: historyLine(subject),
  };
  const at =
    path?.find((p) => p.state === "you") ??
    path?.find((p) => p.state === "now");
  const place = !at
    ? // All of it is over, or nothing started.
      path?.[0].state === "later"
      ? "code"
      : "merged"
    : // Before the merge, the owner still decides.
      at.id === "merged" || at.id === "ended"
      ? "final"
      : at.id === "work" || at.id === "completed"
        ? // Its answer comes first.
          "final"
        : at.id;
  return order[place].flatMap((id) => (said[id] ? [{ id, ...said[id] }] : []));
}

export type Stage = {
  id: string;
  // With the workflow that the card is about, if it is an earlier one.
  subject: Subject;
  now: Now;
  words: Words;
  // Why the words can be old.
  silence?: string;
  // The card needs the owner.
  needed: boolean;
  // The list says "Ready", although there is something else to say first.
  free: boolean;
  // What else needs the owner, and a workflow that they dismissed but can still answer.
  others: Need[];
  path?: Part[];
  lines: Line[];
};

// `chosen` is the need that the owner took from the others. `unsent` says if a text of the
// owner about this work is on no card, and was not sent.
export function stageOf(
  about: Subject,
  { chosen, unsent = false }: { chosen?: string; unsent?: boolean } = {},
): Stage {
  const needs = needsOf(about);
  const ready = dismissedOf(about, needs);
  const need = [...needs, ...ready].find((n) => n.id === chosen) ?? needs[0];
  const now = need?.now ?? restOf(about);
  const subject = now.kind === "run" ? { ...about, run: now.run } : about;
  const path = pathOf(subject, now, need);
  const { busy, task, view } = subject;
  return {
    ...{ now, path, subject, id: idOf(now) },
    words: wordsOf(now, subject, need),
    silence: silenceOf(now, subject),
    needed: !!need,
    free:
      now.kind !== "start" &&
      !!task &&
      taskState(task, view, busy)?.kind === "ready",
    others: [...needs, ...ready].filter(
      (n) => n !== need && n.id !== idOf(now),
    ),
    lines: linesOf(subject, now, path, unsent),
  };
}

// The order to show while the owner reads a line: the ones on screen stay where they are,
// because a node that moves loses the focus. A new one comes after the one it follows.
// `held` are the lines that are open or have the focus.
export function settle(
  before: LineId[],
  next: LineId[],
  held: Set<LineId>,
): LineId[] {
  if (!held.size) return next;
  const kept = before.filter((id) => next.includes(id) || held.has(id));
  return next.reduce((all, id, i) => {
    if (all.includes(id)) return all;
    const at = i ? all.indexOf(next[i - 1]) + 1 : 0;
    return all.toSpliced(at, 0, id);
  }, kept);
}
