import { taskPRs } from "../../../shared/links.ts";
import { taskFromPath } from "../../../shared/tasks.ts";
import { Refusal, type Route } from "../route.ts";
import { read } from "../state.ts";
import { projectOf, tasksOf } from "./projects.ts";

export const tasks: Route[] = [
  {
    method: "GET",
    path: "/api/projects/:id/tasks/:task",
    answer({ params }) {
      const id = taskFromPath(params.task);
      const task = tasksOf(projectOf(params.id)).find((t) => t.id === id);
      if (!task) throw new Refusal(404, "This task is not in this project.");
      return { task, prs: taskPRs(task.id, read()) };
    },
  },
];
