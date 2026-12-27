import { quotas as known } from "../data/quotas.ts";
import { type Route } from "../route.ts";

export const quotas: Route[] = [
  { method: "GET", path: "/api/quotas", answer: () => known },
];
