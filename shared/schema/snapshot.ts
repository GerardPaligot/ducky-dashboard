import { z } from "zod";
import { activity } from "./activity.ts";
import { agent } from "./agents.ts";
import { text } from "./basics.ts";
import { configuration } from "./configurations.ts";
import { fix } from "./conflicts.ts";
import { finding } from "./findings.ts";
import { issue } from "./issues.ts";
import { assignment } from "./launch.ts";
import { plan } from "./plans.ts";
import { duckyProject, sourceProject } from "./projects.ts";
import { publication } from "./publish.ts";
import { pr } from "./pulls.ts";
import { task } from "./tasks.ts";

// One line for each field, in alphabetical order.
export const snapshot = z.object({
  activity: z.array(activity).optional(),
  agents: z.array(agent),
  assignments: z.array(assignment).optional(),
  // How to start agents in each project. Only the overview has them.
  configurations: z.array(configuration).optional(),
  csrf: text.optional(),
  // The page shows them in this order.
  errors: z.object({
    paseo: text.optional(),
    orca: text.optional(),
    asana: text.optional(),
    // GitHub Issues. "github" is for pull requests.
    githubTasks: text.optional(),
    github: text.optional(),
    // The lists were read, but not whose pull requests they hold.
    githubAccount: text.optional(),
    vitals: text.optional(),
    backup: text.optional(),
  }),
  // Only the overview has them. One at most for each pull request.
  findings: z.array(finding).optional(),
  // One at most for each pull request.
  fixes: z.array(fix).optional(),
  issues: z.array(issue),
  // The ID of the kept agent for each task ID.
  kept: z.record(text, text).optional(),
  plans: z.object({ paused: z.boolean(), list: z.array(plan) }).optional(),
  projects: z.array(duckyProject).optional(),
  prs: z.array(pr),
  // The latest request of each agent that is not done.
  publications: z.array(publication).optional(),
  sources: z.array(sourceProject).optional(),
  // How old this result is, in milliseconds, and whether a new one is on its way.
  refresh: z.object({ age: z.number(), running: z.boolean() }).optional(),
  // The repositories whose issues this refresh read. A failed one is missing.
  taskRepositories: z.array(text).optional(),
  tasks: z.array(task),
});

export type Snapshot = z.infer<typeof snapshot>;
