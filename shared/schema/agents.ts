import { z } from "zod";
import { text } from "./basics.ts";
import { progress, unpushed } from "./progress.ts";
import { unsent } from "./publish.ts";
import { orchestratorId } from "./tools.ts";

export const agent = z.object({
  orchestrator: orchestratorId,
  canStop: z.boolean(),
  canOpen: z.boolean(),
  launchId: text.optional(),
  // Absent when Ducky does not know it. The name comes from `accountChoices`.
  account: text.optional(),
  reusable: z.boolean().optional(),
  unread: z.boolean().optional(),
  // What the owner did after this agent ended, so that it needs nobody. It is
  // still unread in its tool.
  cleared: text.optional(),
  // The project whose conversation it is. Then it is about no task and no pull request,
  // and it never asks for the owner outside the page of that project.
  chat: text.optional(),
  // Only with `chat`: whether its tool can send it a message once it is free.
  hears: z.boolean().optional(),
  // The work whose conversation with the Chief of Staff it is, as in `talks.ts`. Then it has
  // `chat` too, and it never counts as somebody who works on the task.
  talk: text.optional(),
  id: text,
  title: text,
  // Ducky started it, and its tool did not confirm the name that Ducky gave.
  unnamed: z.literal(true).optional(),
  provider: text,
  // Its account could not be read, so nobody knows its tool, and `provider` starts with the ID
  // of the account.
  unknownTool: z.literal(true).optional(),
  updatedAt: text,
  status: z.enum(["running", "waiting", "idle", "failed", "done"]),
  // It waits with a question that the Chief of Staff answers, or that its task shows to the
  // owner. Only the overview knows it.
  asksInTask: z.literal(true).optional(),
  taskId: text.optional(),
  branch: text.optional(),
  // The name of `branch` on the code service, only on the wire. See `withPaths`.
  remote: text.optional(),
  // The repository of `branch`. Absent when Ducky does not know it, and
  // on the default branch, which links nothing.
  branchRepository: text.optional(),
  // The URLs of the open pull requests from `branch`.
  branchPRs: z.array(text).optional(),
  cwd: text.optional(),
  // The worktree that holds `cwd`, which can be outside the workspace. Absent when
  // Git does not know it.
  checkout: text.optional(),
  stage: text.optional(),
  url: text.optional(),
  prNumber: z.number().optional(),
  prRepository: text.optional(),
  prVia: z.enum(["title", "branch", "request"]).optional(),
  // Only the overview knows these three.
  progress: progress.optional(),
  // Only on the agent that worked last in its worktree.
  unpushed: unpushed.optional(),
  unsent: unsent.optional(),
  workspace: z.object({ id: text, name: text }).optional(),
  taskLinks: z
    .array(
      z.object({
        taskId: text,
        // "title" is a PR number in the title. "name" is only a matching name.
        via: z.enum(["agent", "title", "branch", "request", "name"]),
      }),
    )
    .optional(),
});

export type Agent = z.infer<typeof agent>;
