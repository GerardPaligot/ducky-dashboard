import { roadmapRequest } from "../../shared/schema/roadmaps.ts";
import { refuse, type Routes } from "../route.ts";

export const roadmaps: Routes = ({ roadmapEngine }) => [
  {
    method: "GET",
    path: "/api/roadmaps/:id/prompts",
    answer: ({ params }) => roadmapEngine.prompts(params.id),
  },
  {
    method: "POST",
    path: "/api/roadmaps",
    answer({ value }) {
      const parsed = roadmapRequest.safeParse(value);
      return parsed.success
        ? roadmapEngine.handle(parsed.data)
        : refuse(400, "Check the plan, then try again.");
    },
  },
];
