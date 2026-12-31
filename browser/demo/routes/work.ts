import { taskFromPath } from "../../../shared/tasks.ts";
import { Refusal, type Route } from "../route.ts";

const projectIn = (query: URLSearchParams) => query.get("project") ?? undefined;

const answers = () => import("../work.ts");

export const work: Route[] = [
  {
    method: "GET",
    path: "/api/needs",
    answer: async ({ query }) => (await answers()).needsNow(projectIn(query)),
  },
  {
    method: "GET",
    path: "/api/work",
    answer: async ({ query }) => (await answers()).workNow(projectIn(query)),
  },
  {
    method: "GET",
    path: "/api/work/:task",
    async answer({ params, query }) {
      const id = taskFromPath(params.task);
      if (!id) throw new Refusal(404, "This is not the ID of a task.");
      return (await answers()).taskNow(id, projectIn(query));
    },
  },
];
