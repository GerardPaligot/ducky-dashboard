import { repositoryOf } from "../../../shared/links.ts";
import { type Route } from "../route.ts";
import { read } from "../state.ts";
import { projectOf } from "./projects.ts";

export const projectPulls: Route[] = [
  {
    method: "GET",
    path: "/api/projects/:id/pulls",
    answer({ params }) {
      const repository = projectOf(params.id).repository.toLowerCase();
      return {
        prs: read().prs.filter((pr) => repositoryOf(pr.url) === repository),
        readAt: new Date().toISOString(),
      };
    },
  },
];
