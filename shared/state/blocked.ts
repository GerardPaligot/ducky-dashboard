import {
  answererOf,
  askingBlock,
  blockState,
  chiefOf,
  choiceOf,
  isOfOwner,
  takenBlock,
  withChoice,
} from "../blocked.ts";
import { asksOwner, isOpen } from "../designs.ts";
import { lateDecision } from "../later.ts";
import {
  lookingNote,
  type Answering,
  type Block,
  type BlockEvent,
} from "../schema/blocks.ts";
import { type ShownDesign } from "../schema/designs.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type ShownRun } from "../schema/workflows.ts";
import { workflowOf } from "../workflows-bots.ts";
import { folderName } from "./follow.ts";

// What the page says about a blocked agent, and about who answers it.

export const answererNames: Record<Answering["by"], string> = {
  you: "You",
  later: "You, then the Chief of Staff",
  lead: "Chief of Staff",
};

// Who answers in a project now, and what keeps its Chief of Staff from it.
export function answererIn(
  { bots, follows, workflows }: Snapshot,
  sourceId: string,
): { by: Answering["by"]; missing?: true; off?: true } {
  const { final, on } = workflowOf(workflows?.saved, sourceId);
  const { answering } = workflows ?? {};
  const by = answererOf({ answering, follows }, sourceId);
  return by === "you"
    ? { by }
    : !chiefOf(bots, sourceId, final)
      ? { by: "you", missing: true }
      : on
        ? { by }
        : { by: "you", off: true };
}

// What a choice of a team changes: nothing in a project of another team or with its own
// choice, without a Chief of Staff or without its workflow.
export function reachOfTeam(
  data: Snapshot,
  team: string,
  by: Exclude<Answering["by"], "you">,
) {
  const { follows } = data;
  const answering = data.workflows?.answering;
  const after = {
    ...data,
    workflows: {
      ...(data.workflows ?? { saved: [], runs: [] }),
      answering: withChoice({ answering, follows }, team, by),
    },
  };
  const all = [
    ...new Set(
      [...(data.projects ?? []), ...(data.unavailable ?? [])].map(
        (p) => p.sourceId,
      ),
    ),
  ].filter((id) => follows?.some((f) => f.sourceId === id && f.team === team));
  const following = all.filter((id) => !choiceOf(answering, id));
  // A project that is not available has no folder in the lists of the tools.
  const names = (ids: string[]) =>
    ids.map(
      (id) =>
        data.unavailable?.find((p) => p.sourceId === id)?.name ??
        folderName(data, id),
    );
  const changed = following.filter((id) => answererIn(after, id).by === by);
  return {
    // What the owner confirms, for the server.
    ids: changed,
    changed: names(changed),
    missing: names(following.filter((id) => answererIn(after, id).missing)),
    off: names(following.filter((id) => answererIn(after, id).off)),
    own: names(all.filter((id) => choiceOf(answering, id))),
  };
}

export type Asking = NonNullable<ReturnType<typeof askingBlock>>;

// What a designer asks the owner. A design that is decided asks nothing.
export const askedByDesigner = (design: ShownDesign) =>
  asksOwner(design)
    ? askingBlock({ blocks: design.blocks, state: { kind: "waiting" } })
    : undefined;

// The same, also while the Chief of Staff looks because the owner did not answer.
export const answerableDesigner = (design: ShownDesign) =>
  askedByDesigner(design) ??
  (isOpen(design)
    ? takenBlock({ blocks: design.blocks, state: { kind: "waiting" } })
    : undefined);

// The first words of the card that has the questions. It shows each of them, so one is
// enough to name only when it is alone.
export function askedText({ asks }: Asking) {
  const own = asks.questions.filter((q) => q.by === "you").length;
  return asks.question && own > 1
    ? `${own} questions wait for you.`
    : undefined;
}

// Each time that an agent of a task stopped early, its designer too, the latest last.
export const blocksOf = ({
  design,
  run,
}: {
  design?: ShownDesign;
  run?: ShownRun;
}) =>
  [...(design?.blocks ?? []), ...(run?.blocks ?? [])].sort(
    (a, b) => Date.parse(a.at) - Date.parse(b.at),
  );

// Whether nobody answers this block any more. A decision about a design ends its question.
export const isPast = (
  { step }: Block,
  { design, run }: { design?: ShownDesign; run?: ShownRun },
) =>
  step === "design"
    ? !design || !isOpen(design)
    : run?.state.kind === "stopped";

// Each question of a blocked agent, with its answer and who gave it. `by` is absent as long
// as the owner has to, and when one text of the owner answered everything.
export function answeredIn({ answer, events }: Block) {
  const sent = events.findLast((e): e is Sent => e.kind === "sent");
  const own = sent?.by === "you" ? sent : undefined;
  return (answer?.answers ?? []).map((reply, i) => {
    const { message, question, reason } = reply;
    const text = own?.answers?.[i] ?? message;
    const isAsked = reply.answer === "ask";
    const by: "you" | "lead" | undefined = own?.answers
      ? isOfOwner({ answer }, i, own)
        ? "you"
        : "lead"
      : own || isAsked
        ? undefined
        : "lead";
    return {
      ...{ by, question, reason, text },
      because: isAsked ? reply.because : undefined,
      // What the owner changed.
      instead: text === message ? undefined : message,
    };
  });
}

type Sent = Extract<BlockEvent, { kind: "sent" }>;

const sentIn = ({ events }: Block) =>
  events.findLast((e): e is Sent => e.kind === "sent" && !e.unsent);

// Who answered the agent, in a few words, or where it is. A workflow that stopped looks at
// nothing and sends nothing.
export function blockLabel(block: Block, stopped: boolean) {
  const state = blockState(block);
  const sent = sentIn(block);
  if (state.kind === "over" && state.check)
    return {
      tone: "passed",
      label: `${state.check === "you" ? "You" : "The Chief of Staff"} asked for a new final check`,
    };
  if (state.kind === "asks" && !stopped)
    return { tone: "waiting", label: "Asks you" };
  if (sent && state.kind !== "asks")
    return {
      tone: "passed",
      label: {
        lead: "The Chief of Staff answered",
        you: "You answered",
        ducky: "Ducky started it again",
      }[sent.by],
    };
  if (stopped || state.kind === "over")
    return { tone: "idle", label: "No answer was sent" };
  if (state.kind === "looking") return { tone: "running", label: lookingNote };
  if (state.kind === "settled")
    return { tone: "running", label: "A new final check starts soon" };
  return {
    tone: "running",
    label:
      state.kind === "sent" && state.by === "you"
        ? "Your answer goes to the agent soon"
        : state.kind === "sent" && state.by === "ducky"
          ? "Ducky starts it again soon"
          : "The answer goes to the agent soon",
  };
}

export function blockEventText(event: BlockEvent, block: Block) {
  const these = (count = 1) => (count > 1 ? "these answers" : "this answer");
  switch (event.kind) {
    case "asked":
      return `Ducky asks you. ${event.reason}`;
    case "sent":
      if (event.by === "ducky")
        return event.unsent
          ? "Ducky did not start it again."
          : "Ducky started it again, with what was already done.";
      if (event.by === "lead")
        return `Ducky ${event.unsent ? "did not send" : "sent"} ${these(block.answer?.answers.length)} to the agent.${block.later?.passed ? " " + lateDecision : ""}`;
      if (event.talk)
        return `You asked for this message to the agent in the conversation${event.unsent ? ", and Ducky did not send it" : ""}: “${event.text}”`;
      // Each one is with its question.
      if (event.answers)
        return event.unsent
          ? `You wrote ${these(event.answers.length)}, and Ducky did not send ${event.answers.length > 1 ? "them" : "it"}.`
          : `You sent ${these(event.answers.length)} to the agent.`;
      return event.unsent
        ? `You wrote this answer, and Ducky did not send it: “${event.text}”`
        : `You wrote to the agent: “${event.text}”`;
    case "over":
      if (event.check)
        return `${event.check === "you" ? "You" : "The Chief of Staff"} said that nothing is left to do, so a new final check of the same commit follows. The agent got nothing.${event.check === "lead" && block.later?.passed ? " " + lateDecision : ""}`;
      switch (event.how) {
        case "on":
          return "The task went on.";
        case "again":
          return "The agent stopped again.";
        case "changed":
          return sentIn(block)
            ? "The agent then did something else."
            : "The agent worked again, or somebody wrote to it, so Ducky sent nothing.";
        case "ended":
          return `The task did not go on. ${event.reason ?? ""}`.trim();
      }
  }
}

// How many answers of the Chief of Staff the agents of a task got.
export const answersOf = (blocks: Block[] = []) =>
  blocks.filter((b) => sentIn(b)?.by === "lead").length;
