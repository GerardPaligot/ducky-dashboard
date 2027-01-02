import { z } from "zod";
import { computerId } from "../../shared/places.ts";
import { orchestratorId } from "../../shared/schema/tools.ts";
import {
  worktreeKeeping,
  worktreeOffer,
  worktreeRemovals,
  worktreeRun,
} from "../../shared/schema/worktrees.ts";
import { keepWorktree } from "../cleanup-remove.ts";
import { located } from "../located.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { findWorktree } from "../worktrees.ts";

const wanted = z.object({
  pr: z.coerce.number().int().positive(),
  orchestrator: orchestratorId,
  // Absent for this Mac, as in the launch that follows.
  computer: computerId.optional(),
});

const dismissal = worktreeRun.pick({ id: true }).strict();

const removing =
  "Ducky is already removing worktrees. Wait for the result, then try again.";

export const worktrees: Routes = ({
  findProject,
  kept,
  projects,
  services,
  worktreeCheck,
  worktreeRemover,
}) => [
  {
    method: "GET",
    path: "/api/projects/:id/worktree",
    async answer({ params, query }) {
      const { data } = wanted.safeParse(Object.fromEntries(query));
      if (!data)
        return refuse(400, "Choose a pull request and an orchestrator.");
      const found = await findProject(params.id);
      if ("status" in found) return found;
      const { catalog, project } = found;
      const there = located(projects, project, { computer: data.computer });
      if ("status" in there) return there;
      const pr = await services.readOpenPR(project.repository, data.pr);
      if (!pr) return refuse(404, "This pull request is not open.");
      return ok(
        worktreeOffer.parse(
          await findWorktree(
            services.git,
            catalog,
            there.root,
            pr,
            data.orchestrator,
            projects.allAssignments(),
            projects.publications(),
          ),
        ),
      );
    },
  },
  {
    method: "GET",
    path: "/api/worktrees",
    answer: async () => ok(await worktreeCheck.read()),
  },
  {
    method: "GET",
    path: "/api/projects/:id/worktrees",
    async answer({ params }) {
      const project = projects.list().find((p) => p.id === params.id);
      return project
        ? ok(await worktreeCheck.readProject(project.sourceId))
        : refuse(404, "This project is not available.");
    },
  },
  {
    method: "GET",
    path: "/api/worktrees/check",
    owned: true,
    answer: () => ok(worktreeCheck.known()),
  },
  {
    method: "GET",
    path: "/api/worktrees/sizes",
    owned: true,
    answer: ({ query }) => ok(worktreeCheck.sizes(query.has("all"))),
  },
  {
    method: "POST",
    path: "/api/worktrees/keep",
    async answer({ value }) {
      const { data } = worktreeKeeping.safeParse(value);
      if (!data) return refuse(400, "Choose a worktree from the list.");
      const answer = await keepWorktree(services, { kept, projects }, data);
      if (answer.status === 200) worktreeCheck.mark(data.id, data.kept);
      return answer;
    },
  },
  {
    method: "GET",
    path: "/api/worktrees/run",
    owned: true,
    answer: () => ok(worktreeRemover.last()),
  },
  {
    method: "POST",
    path: "/api/worktrees/remove",
    answer({ value }) {
      const { data } = worktreeRemovals.safeParse(value);
      if (!data)
        return refuse(400, "Choose at most 250 worktrees from the list.");
      const run = worktreeRemover.start(data);
      return run ? ok(run) : refuse(409, removing);
    },
  },
  {
    method: "POST",
    path: "/api/worktrees/dismiss",
    touches: "ducky",
    answer({ value }) {
      const { data } = dismissal.safeParse(value);
      if (!data) return refuse(400, "Refresh the page, then try again.");
      return worktreeRemover.dismiss(data.id) ? ok() : refuse(409, removing);
    },
  },
];
