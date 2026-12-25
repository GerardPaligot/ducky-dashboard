import { taskFromPath } from "../../shared/tasks.ts";
import { context } from "../launch.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const tasks: Routes = ({ findProject, lastKnown, services }) => [
  {
    method: "GET",
    path: "/api/projects/:id/tasks/:task",
    async answer({ params }) {
      const taskId = taskFromPath(params.task);
      if (!taskId) return refuse(404, "Open the task from its project.");
      const found = await findProject(params.id);
      if ("status" in found) return found;
      const result = await context(services, found.project, taskId);
      if ("error" in result) return refuse(result.status, result.error);
      const { detail } = result;
      return ok({ ...detail, prs: lastKnown(detail.prs) });
    },
  },
];
