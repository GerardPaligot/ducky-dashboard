import { appId } from "../../shared/schema/services.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const issues: Routes = ({ services }) => [
  {
    method: "GET",
    path: "/api/trace",
    async answer({ query }) {
      const id = query.get("id");
      const app = appId.safeParse(query.get("app"));
      if (!id || id.length > 512 || !app.success)
        return refuse(400, "Invalid issue ID.");
      try {
        return ok({ trace: await services.readTrace(app.data, id) });
      } catch {
        return refuse(
          502,
          "Issue details unavailable. Refresh Android vitals.",
        );
      }
    },
  },
];
