import { z } from "zod";
import { resourceId, text } from "./basics.ts";
import { projectServices, serviceStatus } from "./services.ts";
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
  // Everything answered, but not what the link says. Since when Ducky checks again.
  since: z.iso.datetime().optional(),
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
  // `repository` and `tasks` above are short names for what is here.
  services: projectServices,
  // This project, or another one of its repository or folder, has a list that commands of
  // the owner read. So its agents can meet such a task, and their rules name these lists.
  ownLists: z.literal(true).optional(),
});

export type DuckyProject = z.infer<typeof duckyProject>;

// A project as the page shows it.
export const linkedProject = duckyProject.extend({
  outage: outage.optional(),
  // The services that it uses, in the order of the roles. Only the overview has them.
  uses: z.array(serviceStatus).optional(),
});

export type LinkedProject = z.infer<typeof linkedProject>;

// A linked project that is not there. An outage is never one of these.
export const unavailableProject = z.object({
  id: text,
  name: text,
  // The linked one. Git can name another one now.
  repository: text,
  sourceId: resourceId,
  reason: z.enum(["removed", "workspace", "name", "repository"]),
  // What Ducky found, and what the owner can do.
  detail: text,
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
  // The agent tools of the project. One that lacks the folder gets it first. Without any,
  // the project has every tool that has the folder. `agents` below says that it has none.
  orchestrators: z
    .array(orchestratorId)
    .max(orchestratorId.options.length)
    .default([]),
};

const linkedTo = {
  ...added,
  agents: z.literal("none").optional(),
  tasks: taskSource,
  // Absent for the repository of the origin of the folder.
  code: z.literal("none").optional(),
};

export const projectRequest = z.union([
  // Without tasks for now, or with the links that it had before it was removed.
  z.strictObject(added),
  z.strictObject({ ...linkedTo, workspaceId: resourceId }),
  z.strictObject({
    ...linkedTo,
    orchestrator: orchestratorId,
    workspaceName: workspaceTitle,
  }),
]);

export type ProjectRequest = z.infer<typeof projectRequest>;
