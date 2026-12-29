import { z } from "zod";
import { crashServices, shownServices } from "../../services/index.ts";
import { text } from "./basics.ts";
import { taskSource } from "./tasks.ts";
import { orchestratorId } from "./tools.ts";

// What a project can use a service for, in the order of the page.
export const role = z.enum(["agents", "tasks", "code", "crashes"]);

export type Role = z.infer<typeof role>;

// Agents keep working, so only these can be paused.
export const pausable = role.exclude(["agents"]);

export type Pausable = z.infer<typeof pausable>;

// The ID of an app, in the form of the service that has its crashes.
export const appId = text.refine((id) =>
  crashServices().some((s) => s.isApp(id)),
);

// `resumedAt` keeps a wait from counting the time of the last pause.
const pause = {
  pausedAt: z.iso.datetime().optional(),
  resumedAt: z.iso.datetime().optional(),
};

// The services that a project uses, with one entry for each role.
export const projectServices = z.object({
  // Absent for a project from before the services: every tool that has its folder. Empty for a
  // project where no agent starts.
  agents: z.object({
    tools: z.array(orchestratorId).optional(),
    // The tools that the owner removed while their agents still worked, until these end.
    leaving: z.array(orchestratorId).optional(),
  }),
  tasks: z.object({
    source: taskSource,
    // Whether it had the issues of its repository before. Its agents can name them.
    hadIssues: z.literal(true).optional(),
    ...pause,
  }),
  code: z.object({
    repository: text,
    // The default branch of a folder without a code service, when its code became "none".
    // Without `main` or `master`, Git alone cannot tell it from the branch in use.
    base: text.optional(),
    ...pause,
  }),
  // Absent when the project shows no crashes.
  crashes: z.object({ app: appId, ...pause }).optional(),
});

export type ProjectServices = z.infer<typeof projectServices>;

// What the page calls each service of a role, in its order. The entries of a service in two
// roles have two IDs.
export const serviceIds = shownServices().map((s) => s.id);

export type ServiceId = string;

// One service of a project as its page shows it.
export const serviceStatus = z.object({
  id: text.refine((id) => serviceIds.includes(id)),
  role,
  // When its last good answer was read. Absent when nothing was read since Ducky started.
  readAt: z.iso.datetime().optional(),
  // Since when the owner paused it.
  pausedAt: z.iso.datetime().optional(),
  // What does not work, and what the owner can do.
  problem: text.optional(),
  // Nothing failed. The problem is only that there is more than Ducky reads.
  limited: z.literal(true).optional(),
});

export type ServiceStatus = z.infer<typeof serviceStatus>;

// What the form of a project sends. Its code comes from the origin of the folder, or is
// "none". Without a tool, no agent starts.
export const chosenServices = z.strictObject({
  tools: z.array(orchestratorId).max(orchestratorId.options.length),
  tasks: taskSource,
  code: z.literal("none").optional(),
  app: appId.optional(),
});

export type ChosenServices = z.infer<typeof chosenServices>;

export const servicesRequest = z.strictObject({
  projectId: text,
  ...chosenServices.shape,
});

export type ServicesRequest = z.infer<typeof servicesRequest>;

export const pauseRequest = z.strictObject({
  projectId: text,
  role: pausable,
  paused: z.boolean(),
});

export type PauseRequest = z.infer<typeof pauseRequest>;
