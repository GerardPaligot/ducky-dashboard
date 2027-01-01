import { describeCompletion } from "../completions.ts";
import { designLabel } from "../designs.ts";
import { toTryOf } from "../final.ts";
import { redOf } from "../health.ts";
import { type Health } from "../schema/health.ts";
import { runLabel } from "../workflows-words.ts";
import { compassNeed } from "./compass.ts";
import { lessonNeed } from "./lessonsWork.ts";
import { type SilentComputer } from "./missingTools.ts";
import { splitNeed } from "./splits.ts";
import { describeEnd } from "./task-ends.ts";
import { ago, planStatus, roadmapNeed, type Entry } from "./work.ts";

function sinceText(health: Health) {
  const red = redOf(health);
  if (!red) return;
  const { at, number, orEarlier, title } = red.since;
  return `Since ${number ? `#${number} ` : ""}${title} · ${ago(at)}${orEarlier ? " or earlier" : ""}`;
}

const sinceAway = ({ awaySince, items }: SilentComputer) =>
  `Its last answer was ${ago(awaySince)}. Waiting for it: ${items.length}`;

// What an item says under its title. The page shows an agent in another way.
export function detailOf(entry: Entry): string | undefined {
  switch (entry.kind) {
    case "Plan":
      return planStatus(entry.value, false).detail;
    case "Workflow":
      return toTryOf(entry.value) ?? runLabel(entry.value).detail;
    case "Design":
      return designLabel(entry.value).detail;
    case "Result":
      return describeCompletion(entry.value).reason;
    case "Branch":
      return sinceText(entry.value);
    case "Computer":
      return sinceAway(entry.value);
    case "Tool":
      return entry.value.detail;
    case "Lesson":
      return lessonNeed(entry.value)?.detail;
    case "TeamLesson":
      return "Several projects learned it from their reviews.";
    case "Compass":
      return compassNeed(entry.value)?.detail;
    case "Garden":
      return entry.value.need?.detail;
    case "Own":
    case "Refused":
      return entry.value.detail;
    case "Split":
      return splitNeed(entry.value)?.detail;
    case "End":
      return describeEnd(entry.value).detail;
    case "Roadmap":
      return roadmapNeed(entry.value)?.detail;
    case "Agent":
    case "PR":
    case "Task":
      return;
  }
}
