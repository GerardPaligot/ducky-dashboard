import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { taskSource } from "./tasks.ts";
import { orchestratorId } from "./tools.ts";

export const workspace = z.object({ id: resourceId, name: text });

// What did not answer about a project, so its page shows what was known before.
export const outage = z.object({
  reason: text,
  // When that was known. Absent when nothing answered since Ducky started.
  readAt: text.optional(),
  // Nothing can start in the project. False when another tool still answers for it.
  blocked: z.boolean(),
});

export type Outage = z.infer<typeof outage>;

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
  outage: outage.optional(),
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

// A project as the page shows it.
export const linkedProject = duckyProject.extend({ outage: outage.optional() });

export type LinkedProject = z.infer<typeof linkedProject>;

// Why a linked project is certainly not there. An outage is never one of these.
export const unavailableReasons = {
  disabled: "It is disabled in Local projects.",
  workspace:
    "Its workspace is gone: the agent tools answered, and none knows it. Choose Add project to link its tasks to another workspace.",
  name: "Several projects in the agent tool have the same name, so Ducky cannot tell which one has its workspace. Rename one there.",
  repository:
    "The origin of its checkout is not the GitHub repository that you linked. Set it back, or choose Add project to link its tasks again.",
};

export const unavailableProject = z.object({
  id: text,
  name: text,
  reason: z.enum(["disabled", "workspace", "name", "repository"]),
});

export type UnavailableProject = z.infer<typeof unavailableProject>;

export const selection = z.strictObject({
  ids: z.array(resourceId).max(500),
  // What the page showed. A project that was missing then keeps its selection.
  listed: z.array(resourceId).max(500),
});

export const workspaceTitle = text
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^-\x00-\x1f][^\x00-\x1f]*$/u);

const binding = {
  sourceId: resourceId,
  tasks: taskSource,
  // Where to add the folder first. A tool that already has it changes nothing.
  orchestrators: z.array(orchestratorId).max(2).default([]),
};

export const projectRequest = z.union([
  z.strictObject({ ...binding, workspaceId: resourceId }),
  z.strictObject({
    ...binding,
    orchestrator: orchestratorId,
    workspaceName: workspaceTitle,
  }),
]);

export type ProjectRequest = z.infer<typeof projectRequest>;
