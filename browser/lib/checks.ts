import { codeName } from "../../services/index.ts";
import { answerNameOf, askOf } from "../../shared/final.ts";
import { lateText } from "../../shared/later.ts";
import { type Check, type CheckEvent } from "../../shared/schema/checks.ts";

// What the page says about the final check of a workflow.

const tones = { merge: "passed", back: "running", ask: "waiting" };

// The answer of a check, in a few words.
export function answerLabel({ answer, events }: Check) {
  if (answer)
    return {
      tone: askOf({ answer }) ? "running" : tones[answer.kind],
      label: answerNameOf(answer),
    };
  return events.length
    ? { tone: "waiting", label: "No answer" }
    : { tone: "running", label: "Checking" };
}

// Who gets the work back or a text, when its agent is not listed.
export const targets = {
  author: "the bot that wrote the code",
  findings: "the bot that fixes the findings",
  ci: "the bot that fixes CI",
  check: "the bot of the final check",
};

// One thing that happened after a check. `name` is the bot that got the work or
// the text, and `started` whether it already did.
export function eventText(event: CheckEvent, name?: string, started = true) {
  switch (event.kind) {
    case "asked":
      return `Ducky asks you. ${event.reason}`;
    case "sent": {
      const who = name ?? targets[event.to];
      if (event.late) return lateText(who, event.text!, started);
      if (event.talk)
        return `You asked for this message to ${who} in the conversation: “${event.text}”`;
      return event.text
        ? `You wrote to ${who}: “${event.text}”`
        : `Ducky sent it to ${who}.`;
    }
    case "again":
      if (event.unchanged)
        return `The agent changed no code. You asked for a new final check of the same commit${event.text ? `: “${event.text}”` : "."}`;
      if (event.failed !== undefined)
        return `${event.failed} Ducky started a new final check once.`;
      if (event.talk)
        return `You asked for a new final check in the conversation${event.text ? `: “${event.text}”` : "."}`;
      return event.text
        ? `You asked ${name ?? targets.check} for a new final check: “${event.text}”`
        : "You asked for a new final check.";
    case "outdated":
      if (event.unsent)
        return "A new commit came first, so Ducky sent nothing.";
      if (event.reported)
        return "Its agent ended, so a new final check follows.";
      if (event.unchanged)
        return "The agent changed no code, so a new final check of the same commit follows.";
      return "The work has a new commit, so this answer does not count any more.";
    case "merging":
      return `Ducky asked ${codeName()} to merge it.`;
    case "merged":
      return event.by === "ducky" ? "Ducky merged it." : "You merged it.";
  }
}

// What happened after a check, in order.
export const whatHappened = ({ events }: Check) =>
  events.filter(
    ({ kind }) =>
      kind !== "merging" || !events.some((e) => e.kind === "merged"),
  );
