import { z } from "zod";
import { orchestratorId } from "../../shared/schema/tools.ts";
import {
  worktreeOffer,
  worktreeRemoval,
  type WorktreeList,
  type WorktreeRemoved,
} from "../../shared/schema/worktrees.ts";
import { listWorktrees, removeWorktree } from "../cleanup.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { createSizes } from "../sizes.ts";
import { findWorktree } from "../worktrees.ts";

const wanted = z.object({
  pr: z.coerce.number().int().positive(),
  orchestrator: orchestratorId,
});

export const worktrees: Routes = (ducky) => {
  const { findProject, projects, services } = ducky;
  const sizes = createSizes();
  // Checks of the same project that overlap share one answer, and so do those of all
  // the projects, which have no ID here.
  const checking = new Map<string | undefined, Promise<WorktreeList>>();
  function list(sourceId?: string) {
    const running = checking.get(sourceId);
    if (running) return running;
    const check = listWorktrees(ducky, sourceId)
      .then((list) => {
        // Not after a removal, because it can hold the worktree that is gone.
        if (checking.get(sourceId) === check)
          sizes.follow(
            list.worktrees.filter((w) => w.group === "safe"),
            sourceId,
          );
        return list;
      })
      .finally(() => {
        if (checking.get(sourceId) === check) checking.delete(sourceId);
      });
    checking.set(sourceId, check);
    return check;
  }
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
      answer: async () => ok(await list()),
    },
    {
      method: "GET",
      path: "/api/projects/:id/worktrees",
      async answer({ params }) {
        const project = projects.list().find((p) => p.id === params.id);
        return project
          ? ok(await list(project.sourceId))
          : refuse(404, "This project is not available.");
      },
    },
    {
      method: "GET",
      path: "/api/worktrees/sizes",
      answer: () => ok(sizes.read()),
    },
    {
      method: "POST",
      path: "/api/worktrees/remove",
      access: { only: "mac", refusal: "Remove worktrees on your Mac." },
      async answer({ value }) {
        const { data } = worktreeRemoval.safeParse(value);
        if (!data) return refuse(400, "Choose a worktree from the list.");
        // A new list forgets the size of a folder that is gone.
        const freed = data.missing ? undefined : sizes.of(data.id);
        const answer = await removeWorktree(ducky, data);
        // A check that began before can still list it.
        checking.clear();
        if (answer.status !== 200) return answer;
        const removed: WorktreeRemoved = {
          removed: true,
          freed,
        };
        return ok(removed);
      },
    },
  ];
};
