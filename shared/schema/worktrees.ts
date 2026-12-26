import { z } from "zod";
import { agent } from "./agents.ts";
import { resourceId, text } from "./basics.ts";
import { pr } from "./pulls.ts";
import { taskId } from "./tasks.ts";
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

// Why nobody needs a worktree any more.
export const worktreeReason = z.enum([
  "task-complete",
  "pr-merged",
  "pr-closed",
  "inactive",
]);

export type WorktreeReason = z.infer<typeof worktreeReason>;

const head = text.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);

export const worktree = z.object({
  // The checkout path.
  id: resourceId,
  project: text,
  // Every project in Ducky that uses its repository. Two can have the same name.
  sourceIds: z.array(resourceId),
  // The checkout that the others belong to.
  main: z.boolean(),
  // Absent when no branch is checked out.
  branch: text.optional(),
  head,
  group: worktreeGroup,
  // Why it is unknown, or why it cannot be selected.
  note: text.optional(),
  // Only on a "safe" one.
  reason: worktreeReason.optional(),
  // The tasks that it was made for, as far as Ducky knows.
  taskIds: z.array(taskId).optional(),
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

// The bytes that each safe worktree has on the disk. One that waits is absent, and one
// that could not be measured is null.
export const worktreeSizes = z.object({
  sizes: z.record(resourceId, z.number().nullable()),
  measuring: z.boolean(),
});

export type WorktreeSizes = z.infer<typeof worktreeSizes>;

// What the page showed when the owner confirmed. A difference stops the removal.
export const worktreeRemoval = z.strictObject({
  id: resourceId,
  head,
  missing: z.boolean(),
});

export type WorktreeRemoval = z.infer<typeof worktreeRemoval>;

export const worktreeRemoved = z.object({
  removed: z.literal(true),
  // The bytes that it had on the disk. Absent when Ducky did not measure it.
  freed: z.number().optional(),
});

export type WorktreeRemoved = z.infer<typeof worktreeRemoved>;
