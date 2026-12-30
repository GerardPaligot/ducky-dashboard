import { z } from "zod";
import { proposalState } from "./proposals.ts";
import {
  cleanupFields,
  cleanupText,
  mostPlaces,
  ruleText,
  whatLimit,
  whyProblem,
} from "./rule-parts.ts";

// What the Gardener finds in the whole project, and what the owner decided.

const at = z.iso.datetime();

// How many cleanups the owner has to decide about at most.
export const mostCleanups = 3;

// After how many merged pull requests a look can start by itself.
export const startsAfter = { least: 5, usual: 20, most: 50 };

const refused = z.object({ id: z.uuid() });

const commit = z.string().regex(/^[a-f0-9]{40,64}$/);

const after = z.int().min(startsAfter.least).max(startsAfter.most);

// One look of the Gardener at the project.
export const gardenLook = z.object({
  // The request ID of its launch.
  id: z.uuid(),
  projectId: z.uuid(),
  createdAt: at,
  // Ducky started it by itself.
  auto: z.literal(true).optional(),
  // Merged since the last look. Empty while it waits.
  pulls: z.array(z.object({ number: z.int().positive(), mergedAt: at })),
  // The commit of the last look that had an answer, and the one that this look reads.
  from: commit.optional(),
  commit: commit.optional(),
  // The last merge that it read, once it answered. The next one starts after it.
  read: at.optional(),
  state: proposalState(refused),
});

export type GardenLook = z.infer<typeof gardenLook>;

// It is only ever "proposed", "applied" or "closed".
export const gardenCleanup = cleanupText.extend({
  id: z.uuid(),
  projectId: z.uuid(),
  // The look that found it last.
  look: z.uuid(),
  createdAt: at,
  // The owner refused it before, and it has twice as many places now.
  again: z.literal(true).optional(),
  // When the owner refused it, and how many places it had then.
  refused: z.object({ at, places: z.int().min(0) }).optional(),
  state: proposalState(refused),
});

export type GardenCleanup = z.infer<typeof gardenCleanup>;

const { enforced, places, rule } = cleanupFields;

const sentCleanup = z
  .strictObject({
    ...cleanupFields,
    places: z.array(places.element.strict()).min(1).max(mostPlaces),
    rule: rule.unwrap().strict().optional(),
    enforced: enforced.unwrap().strict().optional(),
  })
  .superRefine(({ enforced, kind, rule }, context) => {
    const add = (path: string[], message: string) =>
      context.addIssue({ code: "custom", path, message });
    if ((kind === "enforced") !== !!enforced)
      add(["enforced"], "Only the kind `enforced` has it, and always.");
    if ((kind === "enforced") === !!rule)
      add(["rule"], "Every kind has it, except `enforced`.");
    const why = rule && whyProblem(rule);
    if (why) add(["rule", "why"], why);
  });

// What the agent sends. Ducky counts the places itself.
export const gardenAnswer = z.strictObject({
  cleanups: z.array(sentCleanup).max(mostCleanups),
  // A refused one that has twice as many places now.
  again: z
    .array(z.strictObject({ id: z.uuid(), places: sentCleanup.shape.places }))
    .max(mostCleanups)
    .optional(),
});

export type GardenAnswer = z.infer<typeof gardenAnswer>;

export const gardenRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("look"), projectId: z.uuid() }),
  // After how many merged pull requests a look starts without a click. Null is never.
  z.strictObject({
    type: z.literal("starts"),
    projectId: z.uuid(),
    after: after.nullable(),
  }),
  // New words of the owner.
  z.strictObject({
    type: z.literal("change"),
    id: z.uuid(),
    what: ruleText(whatLimit),
    rule: ruleText().optional(),
  }),
  z.strictObject({
    type: z.literal("refuse"),
    id: z.uuid(),
    refused: z.boolean(),
  }),
  // A look that stopped.
  z.strictObject({ type: z.literal("close"), id: z.uuid() }),
  // Shows an accepted cleanup again when no pull request has it, or gives it up.
  z.strictObject({ type: z.literal("reopen"), id: z.uuid() }),
  z.strictObject({ type: z.literal("leave"), id: z.uuid() }),
]);

export type GardenRequest = z.infer<typeof gardenRequest>;

export const shownGarden = z.object({
  // The last one of each project that is not closed.
  looks: z.array(gardenLook),
  // Those of the last look of each project, also once it is closed.
  cleanups: z.array(gardenCleanup),
  // The projects where a look starts by itself.
  starts: z.array(z.object({ projectId: z.uuid(), after })),
});

export type ShownGarden = z.infer<typeof shownGarden>;

// The open work of a project and the files that it changes, for the dialog.
export const openWork = z.object({
  work: z.array(
    z.object({
      pull: z.int().positive().optional(),
      branch: z.string(),
      files: z.array(z.string()),
    }),
  ),
  // How much work Ducky could not read.
  unread: z.int().min(0),
});

export type OpenWork = z.infer<typeof openWork>;
