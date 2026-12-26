import {
  workflowRequest,
  type ProjectStart,
} from "../../shared/schema/workflows.ts";
import { startBranch } from "../orchestrators/index.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const workflows: Routes = ({
  findProject,
  services,
  workflowEngine,
}) => [
  {
    method: "GET",
    path: "/api/projects/:id/start",
    async answer({ params }) {
      const found = await findProject(params.id);
      if ("status" in found) return found;
      const base = await startBranch(services.git, found.project.sourceId);
      return base
        ? ok({ base } satisfies ProjectStart)
        : refuse(409, "Set origin/HEAD before launching a worktree.");
    },
  },
  {
    method: "POST",
    path: "/api/workflows",
    answer({ value }) {
      const parsed = workflowRequest.safeParse(value);
      return parsed.success
        ? workflowEngine.handle(parsed.data)
        : refuse(400, "Check the bots of this workflow, then save again.");
    },
  },
];
