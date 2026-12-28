import { answerNames } from "../../shared/final.ts";
import { type Check, type CheckEvent } from "../../shared/schema/checks.ts";

// What the page says about the final check of a workflow.

const tones = { merge: "passed", back: "running", ask: "waiting" };

// The answer of a check, in a few words.
export function answerLabel({ answer, events }: Check) {
  if (answer)
    return { tone: tones[answer.kind], label: answerNames[answer.kind] };
  return events.length
    ? { tone: "waiting", label: "No answer" }
    : { tone: "running", label: "Checking" };
}

// Who gets the work back, when its agent is not listed.
const targets = {
  author: "the bot that wrote the code",
  findings: "the bot that fixes the findings",
  ci: "the bot that fixes CI",
};

// One thing that happened after a check. `name` is the bot that got the work.
export function eventText(event: CheckEvent, name?: string) {
  switch (event.kind) {
    case "asked":
      return `Ducky asks you. ${event.reason}`;
    case "sent": {
      const who = name ?? targets[event.to];
      return event.text
        ? `You wrote to ${who}: “${event.text}”`
        : `Ducky sent it to ${who}.`;
    }
    case "again":
      return event.failed === undefined
        ? "You asked for a new final check."
        : `${event.failed} Ducky started a new final check once.`;
    case "outdated":
      return "The pull request has a new commit, so this answer does not count any more.";
    case "merging":
      return "Ducky asked GitHub to merge it.";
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
