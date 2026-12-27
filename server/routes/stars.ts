import { starRequest } from "../../shared/schema/stars.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const stars: Routes = ({ projects, stars }) => [
  {
    method: "POST",
    path: "/api/stars",
    answer({ value }) {
      const { data: request } = starRequest.safeParse(value);
      if (!request) return refuse(400, "Choose a project to star.");
      // No tool has to answer, so the star of a silent project can change too.
      if (!projects.list().some((p) => p.id === request.projectId))
        return refuse(404, notInDucky);
      stars.set(request);
      return ok();
    },
  },
];
