import { askingBlock } from "../blocked.ts";
import { isOver as hasEnded } from "../completions.ts";
import { designLabel, isOpen } from "../designs.ts";
import { lastCheck } from "../final.ts";
import { progressOf } from "../progress.ts";
import { type Agent } from "../schema/agents.ts";
import { type ShownCompletion } from "../schema/completions.ts";
import { type ShownDesign } from "../schema/designs.ts";
import { type PR } from "../schema/pulls.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { agentsOf } from "../workflows-runs.ts";
import { runLabel } from "../workflows-words.ts";
import { askedByDesigner } from "./blocked.ts";
import { isStep, type Planned } from "./planned.ts";
import {
  isLanded,
  live,
  sameUrl,
  starting,
  type Subject,
  unreadPulls,
} from "./stage-subject.ts";
import {
  agentEntry,
  byProgress,
  conflictsRemain,
  designEntry,
  key,
  planEntry,
  prEntry,
  queue,
  resultEntry,
  runEntry,
  taskState,
  toolsProblem,
  unhandled,
  worksBeside,
  type Entry,
  type QueueItem,
  type TaskState,
} from "./work.ts";

// Who asks: the workflow of a task, its design before that, or its result without a pull
// request.
export type Asker = ShownRun | ShownDesign | ShownCompletion;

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
export function needsOf(subject: Subject): Need[] {
  const needs = new Map<string, Need>();
  const { overview, queued, view } = subject;
  for (const { entry, reason, tone } of queued ?? queue(view, overview))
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
export function dismissedOf(subject: Subject, needs: Need[]): Need[] {
  const run = live(subject);
  if (!run || run.state.kind === "waiting") return [];
  const now: Now = { kind: "run", run };
  const { label: reason, tone } = runLabel(run);
  return isLanded(run) || needs.some((n) => n.id === idOf(now))
    ? []
    : [{ id: idOf(now), now, reason, tone }];
}

// Without a workflow that is merged and what it did, because other work can follow it.
export function afterMerge(subject: Subject): Subject {
  const run = live(subject);
  if (!run || !isLanded(run)) return subject;
  const ids = agentsOf(run, subject.overview.assignments);
  return {
    ...{ ...subject, run: undefined },
    agents: subject.agents.filter((a) => !ids.has(a.id)),
    prs: subject.prs.filter((p) => !sameUrl(p.url, run.pull?.url)),
  };
}

// What goes on, or where the work is, when nothing needs the owner.
export function restOf(subject: Subject): Now {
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
