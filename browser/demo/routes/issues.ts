import { Refusal, type Route } from "../route.ts";

export const issues: Route[] = [
  {
    method: "GET",
    path: "/api/trace",
    answer() {
      throw new Refusal(502, "The demo has no sample reports.");
    },
  },
];
