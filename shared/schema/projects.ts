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

// A project that is in Ducky, because the owner added its folder. Projects and
// workspaces are identified by their checkout path.
export const sourceProject = z.object({
  id: resourceId,
  // Those that have the folder and answer. Empty without an outage means that none
  // has it any more.
  orchestrators: z.array(orchestratorId),
  name: text,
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
  removed:
    "It is not in Ducky any more. Choose Add project and its folder to get it back.",
  workspace:
    "Its workspace is gone: the agent tools answered, and none knows it. Choose Add project to link its tasks to another workspace.",
  name: "Several projects in the agent tool have the same name, so Ducky cannot tell which one has its workspace. Rename one there.",
  repository:
    "The origin of its checkout is not the GitHub repository that you linked. Set it back, or choose Add project to link its tasks again.",
};

export const unavailableProject = z.object({
  id: text,
  name: text,
  sourceId: resourceId,
  reason: z.enum(["removed", "workspace", "name", "repository"]),
});

export type UnavailableProject = z.infer<typeof unavailableProject>;

export const projectRemoval = z.strictObject({ sourceId: resourceId });

export const workspaceTitle = text
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^-\x00-\x1f][^\x00-\x1f]*$/u);

const added = {
  sourceId: resourceId,
  // Where to add the folder first. A tool that already has it changes nothing.
  orchestrators: z.array(orchestratorId).max(2).default([]),
};

export const projectRequest = z.union([
  // Without tasks for now, or with the links that it had before it was removed.
  z.strictObject(added),
  z.strictObject({ ...added, tasks: taskSource, workspaceId: resourceId }),
  z.strictObject({
    ...added,
    tasks: taskSource,
    orchestrator: orchestratorId,
    workspaceName: workspaceTitle,
  }),
]);

export type ProjectRequest = z.infer<typeof projectRequest>;
