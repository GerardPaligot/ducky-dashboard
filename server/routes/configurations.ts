import { configurationChange } from "../../shared/schema/configurations.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const configurations: Routes = ({ configurations, projects }) => [
  {
    method: "POST",
    path: "/api/configurations",
    // The form checked the account and the model, and each launch checks again.
    answer({ value }) {
      const parsed = configurationChange.safeParse(value);
      if (!parsed.success)
        return refuse(400, "Check the choices, then save them again.");
      const { settings, ...key } = parsed.data;
      if (!projects.enabled().has(key.sourceId))
        return refuse(403, "Enable this project first.");
      if (settings) configurations.save({ ...key, settings });
      else configurations.remove(key);
      return ok();
    },
  },
];
