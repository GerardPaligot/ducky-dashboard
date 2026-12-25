import { unreadCommenter } from "../../shared/launch.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const comments: Routes = ({ findProject, services }) => [
  {
    method: "GET",
    path: "/api/projects/:id/commenter",
    async answer({ params }) {
      const found = await findProject(params.id);
      if ("status" in found) return found;
      const commenter = await services
        .readCommenter(found.project.repository)
        .catch(() => null);
      return commenter ? ok(commenter) : refuse(502, unreadCommenter);
    },
  },
];
