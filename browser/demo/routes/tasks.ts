import { taskPRs } from "../../../shared/links.ts";
import { Refusal, type Route } from "../route.ts";
import { read } from "../state.ts";
import { projectOf, tasksOf } from "./projects.ts";

export const tasks: Route[] = [
  {
    call: "task",
    answer({ query }) {
      const id = query.get("task");
      const tasks = tasksOf(projectOf(query.get("id")!));
      const task = tasks.find((t) => t.id === id);
      if (!task) throw new Refusal(404, "This task is not in this project.");
      return { task, prs: taskPRs(task.id, read()) };
    },
  },
];
