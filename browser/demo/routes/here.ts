import { type HereAnswer } from "../../../shared/schema/events.ts";
import { type Route } from "../route.ts";
import { read } from "../state.ts";

export const here: Route[] = [
  {
    method: "GET",
    path: "/api/here",
    // No command runs in a folder of the demo.
    answer: (): HereAnswer => ({
      projects: read().projects!.map(({ id, name, repository }) => ({
        ...{ id, name: `${name} in ${repository}`, here: false },
      })),
    }),
  },
];
