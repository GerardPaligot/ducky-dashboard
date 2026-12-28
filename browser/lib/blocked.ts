import { blockState, lookingNote } from "../../shared/blocked.ts";
import { type Block, type BlockEvent } from "../../shared/schema/blocks.ts";

// What the page says about a blocked agent of a plan.

export const answererNames = { you: "You", lead: "Chief of Staff" } as const;

type Sent = Extract<BlockEvent, { kind: "sent" }>;

const sentIn = ({ events }: Block) =>
  events.findLast((e): e is Sent => e.kind === "sent");

// Who answered the agent, in a few words, or where it is.
export function blockLabel(block: Block) {
  const { kind } = blockState(block);
  if (kind === "looking") return { tone: "running", label: lookingNote };
  if (kind === "asks") return { tone: "waiting", label: "Asks you" };
  const sent = sentIn(block);
  if (sent)
    return {
      tone: "passed",
      label:
        sent.by === "lead" ? "The Chief of Staff answered" : "You answered",
    };
  return kind === "answered"
    ? { tone: "running", label: "The answer goes to the agent soon" }
    : { tone: "idle", label: "No answer was sent" };
}

export function blockEventText(event: BlockEvent, { events }: Block) {
  switch (event.kind) {
    case "asked":
      return `Ducky asks you. ${event.reason}`;
    case "sent":
      return event.by === "lead"
        ? "Ducky sent this answer to the agent."
        : `You wrote to the agent: “${event.text}”`;
    case "over":
      switch (event.how) {
        case "on":
          return "The task went on.";
        case "again":
          return "The agent stopped again.";
        case "changed":
          return events.some((e) => e.kind === "sent")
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
