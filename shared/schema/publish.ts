import { z } from "zod";
import { id, resourceId, text } from "./basics.ts";
import { promptLimit } from "./launch.ts";

// The work of an agent that the code service does not have.
export const unsent = z.object({
  repository: text,
  // On this Mac.
  branch: text,
  // On the code service, only when it differs.
  remote: text.optional(),
  // Its bot can still choose that name, so its prompt says how.
  asks: z.literal(true).optional(),
  // The default branch.
  base: text,
  // The pull request that this one opens on top of, and its branch on the code service.
  below: z.object({ number: z.number(), branch: text }).optional(),
  files: z.number(),
  // The open pull request of the branch, if there is one.
  prNumber: z.number().optional(),
  taskId: text.optional(),
  // The whole task, when that one is a sub task. The pull request must not close it.
  partOf: text.optional(),
  // Present when the work was reviewed in Ducky: what its pull request says about that.
  // Absent in it when the project wants no summary.
  reviewed: z.object({ summary: text.optional() }).optional(),
  // The last choice in this project.
  draft: z.boolean(),
  // Why the agent cannot be asked to send it now.
  blocked: text.optional(),
});

export type Unsent = z.infer<typeof unsent>;

// A request to an agent to send its work to the code service.
export const publishRequest = z.strictObject({
  requestId: z.uuid(),
  agentId: id,
  updatedAt: text.min(1).max(64),
  draft: z.boolean(),
  prompt: text.min(1).max(promptLimit.project),
});

export type PublishRequest = z.infer<typeof publishRequest>;

export const publication = z.object({
  requestId: z.uuid(),
  agentId: id,
  sourceId: resourceId,
  // The task of the work. Absent when Ducky did not know it.
  taskId: text.optional(),
  prNumber: z.number().optional(),
  // Only for a new pull request.
  draft: z.boolean().optional(),
  status: z.enum(["started", "uncertain"]),
  // When the owner asked for it.
  createdAt: text,
  // The `updatedAt` of the agent when the request was sent.
  previousUpdate: text,
  // Set once the code service had the work after this request.
  done: z.boolean().optional(),
  // As for a launch: the end of the turn whose work was seen.
  shown: z.iso.datetime().optional(),
});

export type Publication = z.infer<typeof publication>;
