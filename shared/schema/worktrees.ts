import { z } from "zod";
import { agent } from "./agents.ts";
import { resourceId, text } from "./basics.ts";
import { pr } from "./pulls.ts";
import { orchestratorId } from "./tools.ts";

// The worktree that already has the branch of a pull request, or why it cannot be shared.
export const worktreeOffer = z.union([
  z.object({ id: resourceId }),
  z.object({ reason: text }),
]);

export type WorktreeOffer = z.infer<typeof worktreeOffer>;

// Where a worktree stands, in the order the page shows them.
export const worktreeGroup = z.enum([
  "risk",
  "unknown",
  "missing",
  "safe",
  "waiting",
  "active",
  // Nothing is at risk, but Ducky never removes it. `note` says why.
  "kept",
]);

export type WorktreeGroup = z.infer<typeof worktreeGroup>;

const head = text.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);

export const worktree = z.object({
  // The checkout path.
  id: resourceId,
  project: text,
  // Absent when no branch is checked out.
  branch: text.optional(),
  head,
  group: worktreeGroup,
  // Why it is unknown, or why it cannot be selected.
  note: text.optional(),
  // False when Ducky refuses to remove it. Only "safe" and "missing" can be true.
  removable: z.boolean(),
  // Absent when Ducky could not read it.
  activeAt: z.iso.datetime().optional(),
  files: z.number().optional(),
  // Commits that are not on GitHub.
  commits: z.number().optional(),
  agents: z.array(agent.pick({ id: true, title: true, status: true })),
  pr: pr.pick({ number: true, title: true, url: true }).optional(),
  // The tool that removes it. Git removes the others.
  manager: orchestratorId.optional(),
});

export type Worktree = z.infer<typeof worktree>;

export const worktreeList = z.object({
  worktrees: z.array(worktree),
  // The projects whose worktrees could not be listed.
  errors: z.array(z.object({ project: text, reason: text })),
});

export type WorktreeList = z.infer<typeof worktreeList>;

// What the page showed when the owner confirmed. A difference stops the removal.
export const worktreeRemoval = z.strictObject({
  id: resourceId,
  head,
  missing: z.boolean(),
});

export type WorktreeRemoval = z.infer<typeof worktreeRemoval>;
