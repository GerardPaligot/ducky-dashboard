import { Refusal, type Route } from "../route.ts";

export const setup: Route[] = [
  {
    method: "GET",
    path: "/api/setup/:part",
    answer() {
      throw new Refusal(403, "Only the command asks this.");
    },
  },
];
