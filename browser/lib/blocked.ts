import { blockState, lookingNote } from "../../shared/blocked.ts";
import { type Block, type BlockEvent } from "../../shared/schema/blocks.ts";

// What the page says about a blocked agent.

export const answererNames = { you: "You", lead: "Chief of Staff" } as const;

type Sent = Extract<BlockEvent, { kind: "sent" }>;

const sentIn = ({ events }: Block) =>
  events.findLast((e): e is Sent => e.kind === "sent" && !e.unsent);

// Who answered the agent, in a few words, or where it is. A workflow that stopped looks at
// nothing and sends nothing.
export function blockLabel(block: Block, stopped: boolean) {
  const state = blockState(block);
  const sent = sentIn(block);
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
  switch (event.kind) {
    case "asked":
      return `Ducky asks you. ${event.reason}`;
    case "sent":
      if (event.by === "ducky")
        return event.unsent
          ? "Ducky did not start it again."
          : "Ducky started it again, with what was already done.";
      if (event.by === "lead")
        return event.unsent
          ? "Ducky did not send this answer to the agent."
          : "Ducky sent this answer to the agent.";
      if (event.talk)
        return `You asked for this message to the agent in the conversation${event.unsent ? ", and Ducky did not send it" : ""}: “${event.text}”`;
      return event.unsent
        ? `You wrote this answer, and Ducky did not send it: “${event.text}”`
        : `You wrote to the agent: “${event.text}”`;
    case "over":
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
