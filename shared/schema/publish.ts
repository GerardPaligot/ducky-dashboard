import { z } from "zod";
import { id, resourceId, text } from "./basics.ts";

// The work of an agent that GitHub does not have.
export const unsent = z.object({
  repository: text,
  branch: text,
  // The default branch.
  base: text,
  files: z.number(),
  // The open pull request of the branch, if there is one.
  prNumber: z.number().optional(),
  taskId: text.optional(),
  // The last choice in this project.
  draft: z.boolean(),
  // Why the agent cannot be asked to send it now.
  blocked: text.optional(),
});

export type Unsent = z.infer<typeof unsent>;

// A request to an agent to send its work to GitHub.
export const publishRequest = z.strictObject({
  requestId: z.uuid(),
  agentId: id,
  updatedAt: text.min(1).max(64),
  draft: z.boolean(),
  prompt: text.min(1).max(8192),
});

export type PublishRequest = z.infer<typeof publishRequest>;

export const publication = z.object({
  requestId: z.uuid(),
  agentId: id,
  sourceId: resourceId,
  prNumber: z.number().optional(),
  // Only for a new pull request.
  draft: z.boolean().optional(),
  status: z.enum(["started", "uncertain"]),
  createdAt: text,
  // The `updatedAt` of the agent when the request was sent.
  previousUpdate: text,
  // Set once GitHub had the work after this request.
  done: z.boolean().optional(),
});

export type Publication = z.infer<typeof publication>;
