import { ok, type Routes } from "../route.ts";

// What Ducky already knows of every project. It reads nothing.
export const known: Routes = ({ known }) => [
  { method: "GET", path: "/api/known", answer: async () => ok(known()) },
];
