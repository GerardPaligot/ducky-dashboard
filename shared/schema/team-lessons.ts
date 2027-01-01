import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { line } from "./rule-parts.ts";
import { teamRef } from "./team.ts";

// What several projects of one team learned, in one general sentence for its bots.

// How many wait for the owner at a time in one team.
export const mostOpen = 2;

// How many one bot can have.
export const mostLessons = 10;

export const lessonLimit = 300;

export const lessonText = line(lessonLimit);

const source = z.object({
  projectId: z.uuid(),
  // In lower case, as Ducky has it.
  repository: text,
  // The ID in `learnedRules`.
  rule: z.uuid(),
});

export const teamLesson = z.object({
  id: z.uuid(),
  team: teamRef,
  text: lessonText,
  // The code service and the owner there, as `ownerKey` writes them.
  owner: text,
  // The owner is the account of the user.
  personal: z.boolean(),
  sources: z.array(source).min(2),
  // When its state began.
  at: z.iso.datetime(),
  state: z.enum(["proposed", "accepted", "refused"]),
  // The repositories that it had when it was refused.
  refusedWith: z.array(text).optional(),
  // It was refused before, and more projects learned it since.
  again: z.literal(true).optional(),
});

export type TeamLesson = z.infer<typeof teamLesson>;

// What the agent that learns says about one rule of its project.
export const teamAnswer = z.strictObject({
  // A followed rule of this project.
  rule: z.uuid(),
  // The IDs from `teamRules.rules` about the same mistake.
  same: z.array(z.uuid()).min(1).max(50),
  text: lessonText,
  // An ID from `teamRules.lessons` that says it already.
  lesson: z.uuid().optional(),
});

export const teamLessonRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("accept"), id: z.uuid(), text: lessonText }),
  z.strictObject({ type: z.literal("refuse"), id: z.uuid() }),
]);

export type TeamLessonRequest = z.infer<typeof teamLessonRequest>;

const mark = z.object({
  sourceId: resourceId,
  why: z.enum(["other", "none", "public"]),
});

export type LessonMark = z.infer<typeof mark>;

export const shownTeamLessons = z.object({
  lessons: z.array(
    teamLesson.omit({ sources: true, refusedWith: true }).extend({
      // Only for one that waits. Without `text`, the rule is not there any more.
      from: z.array(
        z.object({ projectId: z.uuid(), project: text, text: text.optional() }),
      ),
      marks: z.array(mark),
      // What stops this one, or what Ducky could not check about it.
      why: z.array(text),
    }),
  ),
  // Those that follow the team.
  projects: z.array(z.object({ sourceId: resourceId, name: text })),
  // What cannot be proposed or checked now, and why.
  why: z.array(text),
});

export type ShownTeamLessons = z.infer<typeof shownTeamLessons>;
