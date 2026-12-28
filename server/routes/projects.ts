import {
  projectRemoval,
  projectRequest,
} from "../../shared/schema/projects.ts";
import { trackerNames } from "../../shared/tasks.ts";
import { bindProject } from "../bindings.ts";
import { ok, refuse, type Answer, type Call, type Routes } from "../route.ts";
import { isNow, shown } from "./snapshot.ts";

export const projects: Routes = ({
  directory,
  projectView,
  projects,
  services,
  stars,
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
        const known = projects.list().find((p) => p.id === params.id);
        if (known) services.pace.opened(known.repository);
        if (isNow(query)) services.pace.clicked();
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
          return refuse(400, "Choose a folder, its tasks and a workspace.");
        call.failure =
          "tasks" in parsed.data
            ? `Could not bind the project. Check ${trackerNames[parsed.data.tasks.tracker]} and the workspace list in the agent tool before retrying.`
            : "Could not add the project. Check the list of projects in the agent tool before retrying.";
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
      path: "/api/projects/remove",
      answer: exclusive(async ({ value }) => {
        const parsed = projectRemoval.safeParse(value);
        if (!parsed.success) return refuse(400, "Choose a project.");
        const { sourceId } = parsed.data;
        const leaving = projects.all().filter((p) => p.sourceId === sourceId);
        // First, so that after a crash the owner can remove the project again.
        stars.remove(leaving.map((p) => p.id));
        projects.disable(sourceId);
        return ok();
      }),
    },
  ];
};
