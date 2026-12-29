import { z } from "zod";
import { codeServices } from "../../services/index.ts";
import { commitId, text } from "./basics.ts";

const link = text
  .max(2048)
  .refine((url) => codeServices().some(({ home }) => url.startsWith(home)));

// What came into the default branch: the merge of a pull request, or a commit without
// one.
const change = z.object({
  commit: commitId,
  at: z.iso.datetime(),
  title: text,
  // Only for a pull request.
  number: z.number().optional(),
  url: link,
  // The owner merged or pushed it. Absent when Ducky could not read who the owner is.
  mine: z.boolean().optional(),
  // No commit that Ducky read passed, so an older one can be the first.
  orEarlier: z.literal(true).optional(),
});

const failedCheck = z.object({ name: text, url: link.optional() });

// What CI says about the latest commit of a default branch.
export const healthState = z.discriminatedUnion("kind", [
  // The project has no CI on this branch.
  z.object({ kind: z.literal("none") }),
  z.object({ kind: z.literal("passed") }),
  z.object({
    kind: z.literal("running"),
    // The last commit with a result was broken or not tested.
    red: z.literal(true).optional(),
  }),
  z.object({
    kind: z.literal("broken"),
    // The first one since which no commit passed.
    since: change,
    // The last commit that passed. Absent when it is too old for the list.
    green: commitId.optional(),
    // Those that failed on the latest commit.
    checks: z.array(failedCheck).min(1),
  }),
  z.object({
    kind: z.literal("untested"),
    since: change,
    // The words of the code service, or what Ducky saw.
    reason: text.optional(),
    // The code service allows to run the checks of the latest commit again.
    rerun: z.literal(true).optional(),
  }),
]);

export type HealthState = z.infer<typeof healthState>;

// The default branch of a repository. Two projects can share one.
export const health = z.object({
  repository: text,
  branch: text,
  // The latest one, or the one before it when CI skipped every check of it.
  commit: commitId,
  // Its checks.
  url: link,
  // When the code service said it.
  readAt: z.iso.datetime(),
  // The code service did not answer since.
  late: z.literal(true).optional(),
  state: healthState,
});

export type Health = z.infer<typeof health>;

export const rerunRequest = z.strictObject({
  projectId: z.uuid(),
  // The one that the page showed.
  commit: commitId,
});

export type RerunRequest = z.infer<typeof rerunRequest>;
