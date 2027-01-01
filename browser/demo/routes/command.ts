import { Refusal, type Route } from "../route.ts";

export const command: Route[] = [
  {
    method: "GET",
    path: "/api/command",
    answer() {
      throw new Refusal(403, "Only the command asks this.");
    },
  },
];
