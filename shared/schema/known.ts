// What Ducky already knows of every project, and the pull requests of one of them.
import { z } from "zod";
import { text } from "./basics.ts";
import { health } from "./health.ts";
import { pr } from "./pulls.ts";
import { snapshot } from "./snapshot.ts";
import { task } from "./tasks.ts";

export const projectList = z.object({
  projectId: text,
  readAt: text,
  // The open ones.
  tasks: z.array(task),
});

const count = z.object({ count: z.number(), readAt: text });

export const projectCounts = z.object({
  projectId: text,
  // Absent until they were read.
  pulls: count.optional(),
  worktrees: count.optional(),
});

export const known = snapshot
  .pick({
    ...{ bots: true, follows: true, projects: true, sources: true },
    ...{ starred: true, teams: true, unavailable: true },
  })
  .required()
  .extend({
    version: text,
    lists: z.array(projectList),
    counts: z.array(projectCounts),
    health: z.array(health),
  });

export type Known = z.infer<typeof known>;

// The open pull requests of one project that are the owner's, or ask for their review.
export const projectPulls = z.object({
  prs: z.array(pr),
  readAt: text.optional(),
  problem: text.optional(),
});

export type ProjectPulls = z.infer<typeof projectPulls>;
