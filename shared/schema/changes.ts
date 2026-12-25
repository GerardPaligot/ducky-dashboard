import { z } from "zod";

export const changedFile = z.object({
  path: z.string(),
  status: z.enum(["added", "changed", "deleted"]),
  // Absent for binary files.
  added: z.number().optional(),
  removed: z.number().optional(),
});

export const agentChanges = z.object({
  base: z.string(),
  files: z.array(changedFile),
  // How many files the list leaves out.
  hidden: z.number(),
});

export type AgentChanges = z.infer<typeof agentChanges>;

export const filePatch = z.object({ patch: z.string(), cut: z.boolean() });

export type FilePatch = z.infer<typeof filePatch>;
