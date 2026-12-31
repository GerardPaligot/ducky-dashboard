import { refuse, ok, type Routes } from "../route.ts";

// The pull requests of one project, when the owner opens a page that lists them.
export const projectPulls: Routes = ({ projectPullsOf }) => [
  {
    method: "GET",
    path: "/api/projects/:id/pulls",
    async answer({ params }) {
      const found = await projectPullsOf(params.id);
      return found
        ? ok(found)
        : refuse(404, "This project is not in Ducky any more. Refresh.");
    },
  },
];
