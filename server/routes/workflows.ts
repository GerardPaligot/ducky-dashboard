import {
  workflowRequest,
  type ProjectStart,
} from "../../shared/schema/workflows.ts";
import { startBranch } from "../orchestrators/index.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { explain } from "../sources/problems.ts";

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
    // Only the form of a rule asks for it.
    method: "GET",
    path: "/api/projects/:id/merged",
    async answer({ params }) {
      const found = await findProject(params.id);
      if ("status" in found) return found;
      try {
        return ok(await services.readMergedFiles(found.project.repository));
      } catch (error) {
        return refuse(
          502,
          "Ducky could not read the merged pull requests. " +
            explain("GitHub", error),
        );
      }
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
