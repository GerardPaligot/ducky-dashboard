import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { taskSource } from "./tasks.ts";
import { orchestratorId } from "./tools.ts";

export const workspace = z.object({ id: resourceId, name: text });

// Projects and workspaces are identified by their checkout path.
export const sourceProject = z.object({
  id: resourceId,
  orchestrators: z.array(orchestratorId),
  name: text,
  enabled: z.boolean(),
  repository: text.optional(),
  workspaceCount: z.number(),
  workspaces: z.array(workspace),
  canStart: z.boolean(),
});

export type SourceProject = z.infer<typeof sourceProject>;

export const duckyProject = z.object({
  id: text,
  name: text,
  repository: text,
  sourceId: resourceId,
  workspaceId: resourceId,
  workspaceName: text,
  tasks: taskSource,
});

export type DuckyProject = z.infer<typeof duckyProject>;

export const selection = z.strictObject({
  ids: z.array(resourceId).max(500),
  // What the page showed. A project that was missing then keeps its selection.
  listed: z.array(resourceId).max(500),
});

const binding = { sourceId: resourceId, tasks: taskSource };

export const projectRequest = z.union([
  z.strictObject({ ...binding, workspaceId: resourceId }),
  z.strictObject({
    ...binding,
    orchestrator: orchestratorId,
    workspaceName: text
      .trim()
      .min(1)
      .max(120)
      .regex(/^[^-\x00-\x1f][^\x00-\x1f]*$/u),
  }),
]);

export type ProjectRequest = z.infer<typeof projectRequest>;
