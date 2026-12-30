import { ok, type Routes } from "../route.ts";

// What the overview left out, for one thing that the owner opened.
export const history: Routes = ({ historyOf }) => [
  {
    method: "GET",
    path: "/api/history",
    answer: async ({ query }) => ok(await historyOf(query.get("of") ?? "")),
  },
];
