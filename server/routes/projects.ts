import {
  projectRemoval,
  projectRequest,
} from "../../shared/schema/projects.ts";
import { taskServices, tasksIn } from "../../services/index.ts";
import { pauseRequest, servicesRequest } from "../../shared/schema/services.ts";
import { bindProject } from "../bindings.ts";
import { changeServices, pauseService } from "../project-services.ts";
import { Refusal } from "../refusal.ts";
import { ok, refuse, type Answer, type Call, type Routes } from "../route.ts";
import { explain } from "../sources/problems.ts";
import { isNow, shown } from "./snapshot.ts";

export const projects: Routes = (ducky) => {
  const { everyTool, followServices, projectView, projects } = ducky;
  const { checks, services, stars, team } = ducky;
  let writing = false;
  const exclusive =
    (write: (call: Call) => Promise<Answer>) => async (call: Call) => {
      if (writing)
        return refuse(409, "Wait for the current project update to finish.");
      writing = true;
      try {
        return await write(call);
      } finally {
        followServices();
        writing = false;
      }
    };
  return [
    {
      method: "GET",
      path: "/api/task-lists",
      owned: true,
      async answer({ query }) {
        const service = taskServices().find(
          (s) => s.lists && s.tracker === query.get("tracker"),
        );
        if (!service?.lists) return refuse(400, "Choose a service.");
        const q = query.get("q")?.trim() ?? "";
        if (q.length > 512 || q.includes("\0"))
          return refuse(400, service.lists.invalidQuery);
        const found = await services
          .searchTasks(service.tracker, q)
          .catch((error: unknown) => {
            throw error instanceof Refusal
              ? error
              : new Refusal(502, explain(service.name, error));
          });
        return ok({ lists: found });
      },
    },
    {
      method: "GET",
      path: "/api/projects/:id",
      async answer({ device, params, query }) {
        const known = projects.list().find((p) => p.id === params.id);
        if (known) services.pace.opened(known.repository);
        if (isNow(query)) services.pace.clicked(!device);
        const found = await projectView(params.id).show(isNow(query));
        const { value } = found;
        return "status" in value ? value : shown(ducky.run, found);
      },
    },
    {
      method: "POST",
      path: "/api/projects",
      touches: "everything",
      answer: exclusive(async (call) => {
        const parsed = projectRequest.safeParse(call.value);
        if (!parsed.success)
          return refuse(400, "Choose a folder, its tasks and a workspace.");
        call.failure =
          "tasks" in parsed.data
            ? `Could not bind the project. Check ${tasksIn(parsed.data.tasks).name} and the workspace list in the agent tool before retrying.`
            : "Could not add the project. Check the list of projects in the agent tool before retrying.";
        const before = projects.enabled();
        const answer = await bindProject(
          services,
          projects,
          everyTool,
          parsed.data,
          !!call.device,
        );
        // Nobody chose yet who answers a blocked agent there, so it is the owner.
        for (const sourceId of projects.enabled())
          if (!before.has(sourceId)) checks.setFirstAnswerer(sourceId);
        return answer;
      }),
    },
    {
      method: "POST",
      path: "/api/projects/pause",
      touches: "everything",
      answer: exclusive(async ({ value }) => {
        const { data } = pauseRequest.safeParse(value);
        return data
          ? pauseService(ducky, data)
          : refuse(400, "Choose a service of the project.");
      }),
    },
    {
      method: "POST",
      path: "/api/projects/remove",
      touches: "everything",
      answer: exclusive(async ({ value }) => {
        const parsed = projectRemoval.safeParse(value);
        if (!parsed.success) return refuse(400, "Choose a project.");
        const { sourceId } = parsed.data;
        const leaving = projects.all().filter((p) => p.sourceId === sourceId);
        // First, so that after a crash the owner can remove the project again.
        stars.remove(leaving.map((p) => p.id));
        team.stop(sourceId);
        projects.disable(sourceId);
        return ok();
      }),
    },
    {
      method: "POST",
      path: "/api/projects/services",
      touches: "everything",
      answer: exclusive(async (call) => {
        const { data } = servicesRequest.safeParse(call.value);
        if (!data) return refuse(400, "Choose the agent tools and the tasks.");
        call.failure = `Could not change the services. Check ${tasksIn(data.tasks).name} and the agent tools, then try again.`;
        return changeServices(ducky, data, !!call.device);
      }),
    },
  ];
};
