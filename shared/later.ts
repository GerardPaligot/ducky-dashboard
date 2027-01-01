// What happens when the owner does not answer.
import { askingBlock } from "./blocked.ts";
import { type QueueItem } from "./state/work.ts";
import { type AskReason, type Approving, type Check } from "./schema/checks.ts";
import { type Design, type DesignCheck } from "./schema/designs.ts";
import { ownerHours, type Later } from "./schema/later.ts";
import { type Run, type ShownRun } from "./schema/workflows.ts";

export const afterHours = `After ${ownerHours} hours, the Chief of Staff does.`;

// Who approves the design of a task that is planned or starts now.
export const approvers = {
  you: "You approve it.",
  later: `You approve it. ${afterHours}`,
  lead: "The Chief of Staff approves it.",
} satisfies Record<Approving["by"], string>;

// What Decisions says about it.
export const lateDecision = `The Chief of Staff decided, because you did not answer for ${ownerHours} hours.`;

export const lateText = (who: string, text: string, started: boolean) =>
  started
    ? `Ducky sent this to ${who}, because you did not answer for ${ownerHours} hours: “${text}”`
    : `Ducky sends this to ${who} soon, because you did not answer for ${ownerHours} hours: “${text}”`;

// The reasons whose recommendation can go out without the owner. A new one does not, until
// it is here.
const canGo: AskReason[] = ["scope", "loss", "access"];

type Answer = Pick<
  NonNullable<(Check | DesignCheck)["answer"]>,
  "because" | "kind" | "recommend"
>;

// What goes to the author when the owner does not answer. Only a question, whose advice is to
// send the work back.
const adviceOf = ({ because, kind, recommend }: Answer) =>
  kind === "ask" &&
  because &&
  canGo.includes(because) &&
  recommend?.do === "send"
    ? recommend.message
    : undefined;

// The same for the question of a final check about finished work. The caller asks `wentLate`.
export function finalAdvice(
  run: Pick<Run, "checks" | "dismissed" | "pull" | "state" | "taskId"> &
    (Pick<Run, "next"> | Pick<ShownRun, "local">),
): string | undefined {
  const { checks, dismissed, pull, state, taskId } = run;
  const local = "next" in run ? run.next.local : run.local;
  const last = checks?.at(-1);
  return state.kind === "ready" &&
    !dismissed &&
    taskId &&
    (pull || local?.stays) &&
    last?.answer &&
    !last.events.length &&
    !last.answer.talk
    ? adviceOf(last.answer)
    : undefined;
}

export const designAdvice = ({ answer, asked }: DesignCheck) =>
  answer && !asked ? adviceOf(answer) : undefined;

// When something happens to an item that waits for the owner, if they do not answer.
export type Decides = {
  at: string;
  // Ducky sends the work back. Else the Chief of Staff decides.
  sends?: true;
};

const openWait = (known?: Later, sends?: true): Decides | undefined =>
  known && !known.passed
    ? { at: known.until, ...(sends && { sends }) }
    : undefined;

export function decidesAt({
  entry,
}: Pick<QueueItem, "entry">): Decides | undefined {
  if (entry.kind === "Workflow") {
    const run = entry.value;
    const asking = askingBlock(run);
    return asking
      ? openWait(asking.block.later)
      : finalAdvice(run) !== undefined
        ? openWait(run.checks?.at(-1)?.later, true)
        : undefined;
  }
  if (entry.kind !== "Design") return;
  const { blocks, checks, decides, later, state } = entry.value;
  if (decides !== "you") return;
  if (state.kind === "missing" && state.asks)
    return openWait(
      askingBlock({ blocks, state: { kind: "waiting" } })?.block.later,
    );
  if (state.kind !== "review" || state.failed) return;
  const last = checks?.at(-1);
  if (last?.version === state.version && designAdvice(last))
    return openWait(last.later, true);
  return later?.version === state.version ? openWait(later) : undefined;
}

// Who does it, before the time.
export const decidesText = ({ sends }: Decides, when: string) =>
  sends
    ? `Ducky sends the work back ${when}.`
    : `The Chief of Staff decides ${when}.`;

const days = [
  ...["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
  "Saturday",
];

// When it happens, in the time of the computer. With the day, when it is not today.
export function whenOf(at: string, now: number) {
  const date = new Date(at);
  const isToday = date.toDateString() === new Date(now).toDateString();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${isToday ? "" : `on ${days[date.getDay()]} `}at ${date.getHours()}:${minutes}`;
}

// The question that had no answer, so the owner merges the work.
export const unansweredQuestion = (
  { checks = [] }: Pick<ShownRun, "checks">,
  design?: Pick<Design, "checks">,
) =>
  [
    ...(design?.checks ?? []).filter((c) => c.later?.passed && c.sent),
    ...checks.filter((c) => c.events.some((e) => e.kind === "sent" && e.late)),
  ].findLast((c) => c.answer?.kind === "ask")?.answer?.question;

// Whether a recommendation already went out for this task without the owner. A message that
// never started counts for nothing.
export const wentLate = (
  { checks = [], id }: Pick<Run, "checks" | "id">,
  designs: { ofWork: (id: string) => Pick<Design, "checks"> | undefined },
  started: (requestId: string) => boolean,
) =>
  checks.some(({ events }) => {
    const at = events.findLastIndex((e) => e.kind === "sent" && e.late);
    return (
      at >= 0 &&
      !events.slice(at).some((e) => e.kind === "outdated" && e.unsent)
    );
  }) ||
  !!designs
    .ofWork(id)
    ?.checks?.some(
      ({ answer, later, sent }) =>
        answer?.kind === "ask" && later?.passed && sent && started(sent),
    );
