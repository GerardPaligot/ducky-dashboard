import { unreadCommenter } from "../../shared/launch.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { explain } from "../sources/problems.ts";

export const comments: Routes = ({ findProject, services }) => [
  {
    method: "GET",
    path: "/api/projects/:id/commenter",
    async answer({ params }) {
      const found = await findProject(params.id);
      if ("status" in found) return found;
      return services
        .readCommenter(found.project.repository)
        .then(ok, (error) =>
          refuse(502, unreadCommenter + " " + explain("GitHub", error)),
        );
    },
  },
];
