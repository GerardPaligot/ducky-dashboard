import { events as said } from "../data/events.ts";
import { Refusal, type Route } from "../route.ts";
import { projectOf } from "./projects.ts";

export const events: Route[] = [
  {
    method: "GET",
    path: "/api/events",
    answer({ query }) {
      const { id } = projectOf(query.get("project") ?? "");
      return { events: said[id] ?? [] };
    },
  },
  {
    method: "POST",
    path: "/api/events",
    answer() {
      throw new Refusal(403, "Only a script sends an event.");
    },
  },
];
