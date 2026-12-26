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
  // The addresses of its pull requests, in lowercase, with those of its reviewers and
  // fixers. Also the ones that ended before its last commit.
  pulls: z.array(text).optional(),
  // False when Ducky refuses to remove it. Only "safe" and "missing" can be true.
  removable: z.boolean(),
  // Why Ducky would refuse to remove it. Absent when it is removable.
  refusal: text.optional(),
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
  // Only to name it in the result.
  branch: text.max(1024).optional(),
});

export type WorktreeRemoval = z.infer<typeof worktreeRemoval>;

// The project whose page asked for the removal. Only to show the result there.
const projectId = text.max(1024).optional();

// Ducky removes them one by one, also when the page is closed.
export const worktreeRemovals = z.strictObject({
  projectId,
  worktrees: z.array(worktreeRemoval).min(1).max(500),
});

export const worktreeResult = z.object({
  ...worktreeRemoval.shape,
  // Unconfirmed: Ducky cannot say if the worktree is gone.
  state: z.enum(["waiting", "removing", "removed", "kept", "unconfirmed"]),
  // Why it is not removed.
  reason: text.optional(),
  // The bytes that it had on the disk. Absent when Ducky did not measure it.
  freed: z.number().optional(),
});

export type WorktreeRemovals = z.infer<typeof worktreeRemovals>;

export type WorktreeResult = z.infer<typeof worktreeResult>;

// The last removal that the owner confirmed, on any device.
export const worktreeRun = z.object({
  id: z.uuid(),
  projectId,
  results: z.array(worktreeResult),
});

export type WorktreeRun = z.infer<typeof worktreeRun>;

export const isRemoving = (run?: WorktreeRun | null) =>
  !!run?.results.some(({ state }) => ["waiting", "removing"].includes(state));

// The last check that Ducky made by itself, without a wait for the next one.
export const worktreeCheck = z.object({
  // Absent until a check succeeds.
  list: worktreeList.optional(),
  // A newer check runs or waits, for example after a merge.
  checking: z.boolean(),
  sizes: worktreeSizes,
});

export type WorktreeCheck = z.infer<typeof worktreeCheck>;
