import { ok, refuse, type Routes } from "../route.ts";

export const issues: Routes = ({ services }) => [
  {
    method: "GET",
    path: "/api/trace",
    async answer({ query }) {
      const id = query.get("id");
      if (!id || id.length > 512) return refuse(400, "Invalid issue ID.");
      try {
        return ok({ trace: await services.readTrace(id) });
      } catch {
        return refuse(
          502,
          "Issue details unavailable. Refresh Android vitals.",
        );
      }
    },
  },
];
