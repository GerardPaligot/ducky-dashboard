import { acceptedIn, needsDecision } from "../lessons.ts";
import { type Lesson } from "../schema/lessons.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type Entry, type QueueItem } from "./work.ts";

// What an agent learned from the reviews of a project. Its key is the item of its
// notification.
export const lessonEntry = (value: Lesson): Entry => ({
  kind: "Lesson",
  value: { ...value, title: "Rules from the reviews" },
});

// Why the rules of a lesson need the owner.
export function lessonNeed({ rules, state }: Lesson) {
  if (state.kind === "stopped")
    return { reason: "Learning stopped", detail: state.reason };
  if (state.kind !== "proposed") return;
  const left = rules.filter((r) => !r.answer).length;
  return left
    ? {
        reason: "Rules to decide",
        detail: `${left < rules.length ? `${left} of ` : ""}${rules.length} ${rules.length === 1 ? "rule" : "rules"} to decide`,
      }
    : acceptedIn({ rules }).length
      ? { reason: "Rules to apply", detail: "You decided about each one." }
      : { reason: "Rules to close", detail: "You refused all of them." };
}

type Waiting = NonNullable<NonNullable<Snapshot["lessons"]>["team"]>[number];

export type WaitingLesson = Omit<Waiting, "name"> & { title: string };

// A lesson for a whole team that waits for the owner. The projects behind it share one item.
export const teamLessonEntry = ({ name, ...value }: Waiting): Entry => ({
  kind: "TeamLesson",
  value: { ...value, title: `A lesson for ${name}` },
});

export const lessonQueue = ({ lessons }: Snapshot): QueueItem[] => [
  ...(lessons?.list ?? []).filter(needsDecision).map((lesson) => ({
    entry: lessonEntry(lesson),
    tone: "waiting",
    reason: lessonNeed(lesson)!.reason,
  })),
  ...(lessons?.team ?? []).map((lesson) => ({
    entry: teamLessonEntry(lesson),
    tone: "waiting",
    reason: "Lesson to decide",
  })),
];
