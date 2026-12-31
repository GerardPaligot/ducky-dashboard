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

// Where the rules put a worktree. The page shows them in three sections.
export const worktreeGroup = z.enum([
  "risk",
  "unknown",
  "missing",
  "safe",
  "waiting",
  "active",
  // As "safe", except that it was used in the last 7 days, but not in the last hour. Only
  // the owner selects it, row by row.
  "recent",
  // Where the looks at a whole project read, with nothing to lose. The owner can select it,
  // and it is never proposed.
  "reading",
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
  // Only looks at a whole project worked there, and they ended.
  "look-over",
]);

export type WorktreeReason = z.infer<typeof worktreeReason>;

const head = text.regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);

export const worktree = z.object({
  // The checkout path.
  id: resourceId,
  // Of its task, or else of its pull request, its agent or its branch.
  title: text,
  project: text,
  // Every project in Ducky that uses its repository. Two can have the same name.
  sourceIds: z.array(resourceId),
  // The checkout that the others belong to.
  main: z.boolean(),
  // Absent when no branch is checked out.
  branch: text.optional(),
  // The name of its branch on the code service, when that is another one.
  remote: text.optional(),
  head,
  group: worktreeGroup,
  // The owner keeps it, whatever its group is. Ducky then refuses to remove it, unless
  // its folder is missing.
  kept: z.boolean(),
  // Why it is unknown, or why it cannot be selected.
  note: text.optional(),
  // Only on a "safe" one.
  reason: worktreeReason.optional(),
  // The tasks that it was made for, as far as Ducky knows.
  taskIds: z.array(taskId).optional(),
  // The addresses of its pull requests, in lowercase, with those of its reviewers and
  // fixers. Also the ones that ended before its last commit.
  pulls: z.array(text).optional(),
  // False when the rules refuse to remove it. Only "safe", "recent", "reading"
  // and "missing" can be true.
  removable: z.boolean(),
  // Absent when Ducky could not read it.
  activeAt: z.iso.datetime().optional(),
  files: z.number().optional(),
  // Commits that are not on the code service, or not in the default branch when the folder
  // has no code service.
  commits: z.number().optional(),
  alone: z.literal(true).optional(),
  // One with `talk` is the conversation of a task, which goes away with its worktree.
  agents: z.array(
    agent.pick({ id: true, title: true, status: true, talk: true }),
  ),
  pr: pr.pick({ number: true, title: true, url: true }).optional(),
  // The tool that removes it. Git removes the others.
  manager: orchestratorId.optional(),
});

export type Worktree = z.infer<typeof worktree>;

export const worktreeList = z.object({
  worktrees: z.array(worktree),
  // The projects whose worktrees could not be listed, or whose list lacks something.
  errors: z.array(
    z.object({
      project: text,
      // For the page of each project, because two can have the same name.
      sourceIds: z.array(text).optional(),
      reason: text,
    }),
  ),
});

export type WorktreeList = z.infer<typeof worktreeList>;

// The bytes that each worktree has on the disk. One that waits is absent, and one that
// could not be measured is null. The safe ones come first, and the others only when the
// page asks for all.
export const worktreeSizes = z.object({
  sizes: z.record(resourceId, z.number().nullable()),
  measuring: z.boolean(),
});

export type WorktreeSizes = z.infer<typeof worktreeSizes>;

// What the page showed when the owner confirmed. Another commit, or a folder that is
// gone or back, stops the removal. The group says which rules it was selected under. The
// rest is only for the result, because the worktree is not in the list any more.
export const worktreeRemoval = worktree
  .pick({
    ...{ id: true, title: true, project: true, taskIds: true },
    ...{ branch: true, head: true, group: true, reason: true },
    ...{ activeAt: true, manager: true },
  })
  .strict();

export type WorktreeRemoval = z.infer<typeof worktreeRemoval>;

// Changes nothing in Git or in a tool.
export const worktreeKeeping = z.strictObject({
  id: resourceId,
  kept: z.boolean(),
});

export type WorktreeKeeping = z.infer<typeof worktreeKeeping>;

// The list on screen: the one of a project, a task or a pull request, or else the page
// Worktrees. Only to show the result there.
export const worktreePlace = z.strictObject({
  projectId: text.max(1024).optional(),
  taskId: text.max(1024).optional(),
  // Its address, in lowercase.
  pull: text.max(1024).optional(),
});

export type WorktreePlace = z.infer<typeof worktreePlace>;

// Ducky removes them one by one, also when the page is closed.
export const worktreeRemovals = z.strictObject({
  place: worktreePlace,
  worktrees: z.array(worktreeRemoval).min(1).max(250),
});

export type WorktreeRemovals = z.infer<typeof worktreeRemovals>;

export const worktreeResult = z.object({
  worktree: worktreeRemoval,
  // Unconfirmed: Ducky cannot say if the worktree is gone.
  state: z.enum(["waiting", "removing", "removed", "stayed", "unconfirmed"]),
  // Why it is not removed.
  reason: text.optional(),
  // The bytes that it had on the disk. Absent when Ducky did not measure it.
  freed: z.number().optional(),
});

export type WorktreeResult = z.infer<typeof worktreeResult>;

// The last removal that the owner confirmed, on any device.
export const worktreeRun = z.object({
  id: z.uuid(),
  place: worktreePlace,
  results: z.array(worktreeResult),
});

export type WorktreeRun = z.infer<typeof worktreeRun>;

export const isRemoving = (run?: WorktreeRun | null) =>
  !!run?.results.some(({ state }) => ["waiting", "removing"].includes(state));

// The last check that Ducky made by itself, without a wait for the next one.
export const worktreeCheck = z.object({
  // Absent until a check succeeds.
  list: worktreeList.optional(),
  // Why there is no list, after a check that failed.
  problem: text.optional(),
  // A newer check runs or waits, for example after a merge.
  checking: z.boolean(),
  sizes: worktreeSizes,
});

export type WorktreeCheck = z.infer<typeof worktreeCheck>;
