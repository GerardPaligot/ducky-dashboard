import { mergeRequest } from "../../shared/schema/merges.ts";
import { pullUrl } from "../../shared/schema/pulls.ts";
import { repositoryOf } from "../../shared/links.ts";
import { pausedReason } from "../../shared/services.ts";
import { afterAnswer } from "../checks.ts";
import { merge as send, offerMerge } from "../merge.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const merge: Routes = ({
  changed,
  touchOf,
  merges,
  projects,
  services,
  worktreeCheck,
}) => {
  // A merge from the page of a project obeys the pause of this project.
  const whyPaused = (id?: string | null) => {
    const project = projects.list().find((p) => p.id === id);
    const reason = project && pausedReason(project, "code");
    return reason && refuse(409, reason + " Nothing was merged.");
  };
  return [
    {
      method: "GET",
      path: "/api/merge",
      async answer({ query }) {
        const { data } = pullUrl.safeParse(query.get("url"));
        if (!data)
          return refuse(
            400,
            "Refresh the dashboard, then choose the pull request.",
          );
        const paused = whyPaused(query.get("project"));
        if (paused) return paused;
        try {
          return ok(await offerMerge(services, merges, data));
        } catch (error) {
          // It can already be merged, which the page does not know yet.
          changed(touchOf({ path: "/api/merge" }, { value: data }));
          throw error;
        }
      },
    },
    {
      method: "POST",
      path: "/api/merge",
      async answer({ value }) {
        const { data } = mergeRequest.safeParse(value);
        if (!data) return refuse(400, "Open the confirmation again.");
        const { projectId, ...request } = data;
        const paused = whyPaused(projectId);
        if (paused) return paused;
        await send(services, merges, request, { by: "owner" });
        // In the background, because it takes long.
        // Only the projects of its repository can have its worktrees.
        const repository = repositoryOf(request.url);
        worktreeCheck.changed(
          projects
            .list()
            .filter((p) => p.repository.toLowerCase() === repository)
            .map((p) => p.sourceId),
          afterAnswer,
        );
        return ok();
      },
    },
  ];
};
