// What Ducky reminds the owner of while it still waits, and what makes a wait another one.
import { readyLabel } from "../attention.ts";
import { askedAt, askingBlock } from "../blocked.ts";
import { questionAt } from "../designs.ts";
import { lastCheck, toTryReason } from "../final.ts";
import { needsOwner as stepNeedsOwner } from "../roadmaps.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { splitNeeds } from "../splits.ts";
import { finalAnswer, lacksProject } from "../workflows-runs.ts";
import { askedByDesigner } from "./blocked.ts";
import { waitsSince } from "./needs.ts";
import { type QueueItem } from "./work.ts";

// What waits, in the words of a reminder. Nothing for what Ducky does not remind of. A new
// kind of item does not compile without its line here.
export function reminderOf({ entry, reason }: QueueItem): string | undefined {
  switch (entry.kind) {
    case "Design":
      return askedByDesigner(entry.value)
        ? "question of the designer"
        : entry.value.stuck
          ? "design that cannot work"
          : "design to review";
    case "Roadmap":
      return entry.value.state.kind === "proposed"
        ? "plan to approve"
        : "plan that needs you";
    case "Split":
      return "split that needs you";
    case "Plan":
      return "planned agent";
    case "Workflow": {
      const run = entry.value;
      if (reason === toTryReason) return;
      if (lacksProject(run)) return "project that is not available";
      if (askingBlock(run)) return "agent that waits for you";
      if (finalAnswer(run)?.kind === "asks")
        return "question of the Chief of Staff";
      return run.state.kind === "ready"
        ? "work that is ready"
        : "workflow that needs you";
    }
    case "Result":
      return "result that needs you";
    case "Agent":
      return entry.value.status === "waiting"
        ? "agent that waits for you"
        : undefined;
    case "PR":
      return reason.includes(readyLabel)
        ? "pull request that is ready"
        : undefined;
    case "Task":
    case "Lesson":
    case "TeamLesson":
    case "Compass":
    case "Garden":
    case "Branch":
    case "Tool":
    case "Computer":
    // Its start sends no notification either.
    case "Own":
    // Nothing waits for the owner.
    case "Refused":
    // The work of its task is already over.
    case "End":
      return;
  }
}

const blockWait = ({ block }: NonNullable<ReturnType<typeof askingBlock>>) =>
  `block ${block.id} ${askedAt(block)}`;

// The same item with another ID needs the owner for something new. It has the time of the
// state wherever Ducky knows it, so a wait that comes back is another one.
function waitId({ entry }: QueueItem): string {
  switch (entry.kind) {
    case "Workflow": {
      const run = entry.value;
      const asking = askingBlock(run);
      if (asking) return blockWait(asking);
      const answer = finalAnswer(run);
      if (answer?.kind === "asks")
        return `check ${lastCheck(run)!.requestId} ${answer.at}`;
      const { state } = run;
      return state.kind === "waiting"
        ? `waiting ${state.step}`
        : `${state.kind} ${state.at ?? ""}`;
    }
    case "Design": {
      const { returns, state, stuck } = entry.value;
      const asking = askedByDesigner(entry.value);
      if (asking) return blockWait(asking);
      if (stuck) return `stuck ${returns?.at(-1)?.id ?? ""}`;
      const version = "version" in state ? state.version : "";
      return `${state.kind} ${version} ${questionAt(entry.value) ?? ""}`;
    }
    case "Roadmap": {
      const { state, steps } = entry.value;
      return state.kind === "proposed"
        ? "proposed"
        : steps
            .filter((step) => stepNeedsOwner(step.state))
            .map(({ launchId, stateAt = "" }) => `${launchId} ${stateAt}`)
            .join(" ");
    }
    case "Split":
      return splitNeeds(entry.value)
        .map((need) => need.key)
        .join(" ");
    case "Result":
      return String(entry.value.events.length);
    case "Plan":
      return entry.value.state.kind;
    case "Agent":
      return entry.value.status;
    case "PR":
      return `ready ${entry.value.headRefOid ?? ""}`;
    default:
      return entry.kind;
  }
}

// The news can still be the one of an earlier wait of the same item, so it never says since
// when this one is.
export const waitOf = (item: QueueItem, data: Snapshot) => ({
  id: waitId(item),
  since: waitsSince(item, { ...data, activity: [] }),
});
