import { z } from "zod";
import { orchestratorId } from "../../shared/schema/tools.ts";
import {
  worktreeOffer,
  worktreeRemoval,
  type WorktreeList,
} from "../../shared/schema/worktrees.ts";
import { listWorktrees, removeWorktree } from "../cleanup.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { findWorktree } from "../worktrees.ts";

const wanted = z.object({
  pr: z.coerce.number().int().positive(),
  orchestrator: orchestratorId,
});

export const worktrees: Routes = ({
  directory,
  findProject,
  projects,
  services,
}) => {
  // Checks that overlap share one answer. Each reads every worktree.
  let checking: Promise<WorktreeList> | undefined;
  return [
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
        const pr = await services.readOpenPR(project.repository, data.pr);
        if (!pr) return refuse(404, "This pull request is not open.");
        return ok(
          worktreeOffer.parse(
            await findWorktree(
              catalog,
              project.sourceId,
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
      answer: async () =>
        ok(
          await (checking ??= listWorktrees(
            services,
            projects,
            directory,
          ).finally(() => {
            checking = undefined;
          })),
        ),
    },
    {
      method: "POST",
      path: "/api/worktrees/remove",
      access: { only: "mac", refusal: "Remove worktrees on your Mac." },
      answer({ value }) {
        const parsed = worktreeRemoval.safeParse(value);
        return parsed.success
          ? removeWorktree(services, projects, directory, parsed.data)
          : refuse(400, "Choose a worktree from the list.");
      },
    },
  ];
};
