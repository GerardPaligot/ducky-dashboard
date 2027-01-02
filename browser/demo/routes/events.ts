import { events as said } from "../data/events.ts";
import { type Route } from "../route.ts";
import { projectOf } from "./projects.ts";

export const events: Route[] = [
  {
    call: "events",
    answer({ query }) {
      const { id } = projectOf(query.get("project") ?? "");
      return { events: said[id] ?? [] };
    },
  },
];
