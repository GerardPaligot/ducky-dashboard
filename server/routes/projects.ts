import { projectRequest, selection } from "../../shared/schema/projects.ts";
import { trackerNames } from "../../shared/tasks.ts";
import { bindProject } from "../bindings.ts";
import { notListed } from "../messages.ts";
import { ok, refuse, type Answer, type Call, type Routes } from "../route.ts";
import { isNow, shown } from "./snapshot.ts";

export const projects: Routes = ({
  directory,
  projectView,
  projects,
  services,
}) => {
  let writing = false;
  const exclusive =
    (write: (call: Call) => Promise<Answer>) => async (call: Call) => {
      if (writing)
        return refuse(409, "Wait for the current project update to finish.");
      writing = true;
      try {
        return await write(call);
      } finally {
        writing = false;
      }
    };
  return [
    {
      method: "GET",
      path: "/api/asana-projects",
      async answer({ query }) {
        const q = query.get("q")?.trim() ?? "";
        if (q.length > 512 || q.includes("\0"))
          return refuse(400, "Enter a project name, Asana URL or ID.");
        return ok({ projects: await services.searchAsanaProjects(q) });
      },
    },
    {
      method: "GET",
      path: "/api/projects/:id",
      async answer({ params, query }) {
        const { value, ...state } = await projectView(params.id).show(
          isNow(query),
        );
        return "status" in value ? value : shown({ value, ...state });
      },
    },
    {
      method: "POST",
      path: "/api/projects",
      answer: exclusive(async (call) => {
        const parsed = projectRequest.safeParse(call.value);
        if (!parsed.success)
          return refuse(400, "Choose a project, its tasks and a workspace.");
        const { tracker } = parsed.data.tasks;
        call.failure = `Could not bind the project. Check ${trackerNames[tracker]} and the workspace list in the agent tool before retrying.`;
        return bindProject(
          services,
          projects,
          directory,
          parsed.data,
          !!call.device,
        );
      }),
    },
    {
      method: "POST",
      path: "/api/selection",
      answer: exclusive(async ({ value }) => {
        const parsed = selection.safeParse(value);
        if (!parsed.success) return refuse(400, "Choose valid projects.");
        const { ids, listed } = parsed.data;
        const catalog = await directory();
        const known = new Set([
          ...catalog.sources.map((d) => d.project.id),
          // A tool that does not answer cannot undo the selection.
          ...projects.enabled(),
        ]);
        if (ids.some((id) => !known.has(id)))
          return catalog.errors.length
            ? notListed(catalog, "")
            : refuse(400, "Refresh the list of projects.");
        projects.select(ids, listed);
        return ok();
      }),
    },
  ];
};
