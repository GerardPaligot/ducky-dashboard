import { rerunRequest } from "../../shared/schema/health.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { alone } from "../worktrees.ts";

export const health: Routes = ({ services, viewProject }) => [
  {
    method: "POST",
    path: "/api/health/rerun",
    async answer({ value }) {
      const { data } = rerunRequest.safeParse(value);
      if (!data) return refuse(400, "Open the confirmation again.");
      const found = await viewProject(data.projectId);
      if ("status" in found) return found;
      const { repository } = found.project;
      // The second of two clicks finds what the first one did.
      await alone("rerun " + repository.toLowerCase(), () =>
        services.rerunChecks(repository, data.commit),
      );
      return ok();
    },
  },
];
