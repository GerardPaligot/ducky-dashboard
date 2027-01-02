import { aboutIn } from "../../shared/results.ts";
import { resultsRequest } from "../../shared/schema/results.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";

// What each bot brought. None of these asks the code service.
export const results: Routes = ({ projects, resultEngine }) => {
  const linked = (id: string | null) =>
    projects.list().find((p) => p.id === id);
  return [
    {
      method: "GET",
      path: "/api/results",
      owned: true,
      async answer({ query }) {
        const project = linked(query.get("project"));
        if (!project) return refuse(404, notInDucky);
        return ok(await resultEngine.show(project, aboutIn(query)));
      },
    },
    {
      method: "GET",
      path: "/api/results/suspects",
      owned: true,
      async answer({ query }) {
        const project = linked(query.get("project"));
        const pull = Number(query.get("pull"));
        if (!project) return refuse(404, notInDucky);
        if (!Number.isSafeInteger(pull) || pull < 1)
          return refuse(400, "Choose a pull request.");
        return resultEngine.suggest(project, pull);
      },
    },
    {
      method: "POST",
      path: "/api/results",
      touches: "ducky",
      answer({ value }) {
        const { data } = resultsRequest.safeParse(value);
        if (!data) return refuse(400, "Refresh the page, then try again.");
        const project = linked(data.projectId);
        return project
          ? resultEngine.change(project, data)
          : refuse(404, notInDucky);
      },
    },
  ];
};
