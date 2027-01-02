import { taskId } from "../../shared/schema/tasks.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const costs: Routes = ({ costEngine, projects, projectView }) => {
  const isLinked = (id: string | null) =>
    projects.list().some((p) => p.id === id);
  return [
    {
      method: "GET",
      path: "/api/costs/task",
      owned: true,
      async answer({ query }) {
        const project = query.get("project") ?? "";
        const task = taskId.safeParse(query.get("task")).data;
        if (!task) return refuse(400, "Refresh the page, then open the task.");
        if (!isLinked(project)) return refuse(404, notInDucky);
        return ok(await costEngine.ofTask(project, task));
      },
    },
    {
      method: "GET",
      path: "/api/costs/project",
      owned: true,
      async answer({ query }) {
        const project = query.get("project") ?? "";
        if (!isLinked(project)) return refuse(404, notInDucky);
        // Its tasks only tell which ones were merged in the past.
        const tasks = await projectView(project)
          .show()
          .then(
            ({ value }) => ("status" in value ? [] : value.tasks),
            () => [],
          );
        return ok(await costEngine.ofProject(project, tasks));
      },
    },
  ];
};
