import { taskFromPath } from "../../shared/tasks.ts";
import { context } from "../launch-context.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const tasks: Routes = ({ lastKnown, latest, services, viewProject }) => [
  {
    method: "GET",
    path: "/api/projects/:id/tasks/:task",
    async answer({ params }) {
      const taskId = taskFromPath(params.task);
      if (!taskId) return refuse(404, "Open the task from its project.");
      const found = await viewProject(params.id);
      if ("status" in found) return found;
      const { code, tasks } = found.project.services;
      const result = await context(
        ...([services, found.project, taskId, "all"] as const),
        !!(code.pausedAt ?? tasks.pausedAt),
      );
      if ("error" in result) return refuse(result.status, result.error);
      const { detail } = result;
      const [task] = latest.tasks([detail.task]);
      return ok({ ...detail, task, prs: lastKnown(detail.prs) });
    },
  },
];
