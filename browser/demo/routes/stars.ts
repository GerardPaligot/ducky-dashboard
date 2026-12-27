import { starRequest } from "../../../shared/schema/stars.ts";
import { withStar } from "../../../shared/stars.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change } from "../state.ts";
import { projectOf } from "./projects.ts";

export const stars: Route[] = [
  {
    method: "POST",
    path: "/api/stars",
    answer({ value }: Call) {
      const { data: request } = starRequest.safeParse(value);
      if (!request) throw new Refusal(400, "Choose a project to star.");
      projectOf(request.projectId);
      change((old) => ({ ...old, starred: withStar(old.starred, request) }));
    },
  },
];
