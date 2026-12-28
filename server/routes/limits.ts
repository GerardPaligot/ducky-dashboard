import { limitRequest } from "../../shared/schema/limits.ts";
import { botsAt, removeFirst, workflowOf } from "../../shared/workflows.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { takesBots } from "../team.ts";

export const limits: Routes = ({ bots, limits, projects, workflows }) => [
  {
    method: "POST",
    path: "/api/limits",
    answer({ value }) {
      const parsed = limitRequest.safeParse(value);
      if (!parsed.success)
        return refuse(400, "Check the limit, then save again.");
      const request = parsed.data;
      if (
        request.type === "project" &&
        !projects.enabled().has(request.sourceId)
      )
        return refuse(403, notInDucky);
      if (request.type === "reviewers") {
        const { reviewers, sourceId } = request;
        if (!takesBots(projects, sourceId)) return refuse(403, notInDucky);
        const workflow = workflowOf(workflows.list(), sourceId);
        const chosen = botsAt("review", workflow, bots.list());
        if (chosen.length > reviewers)
          return refuse(
            409,
            removeFirst(
              chosen.length,
              reviewers,
              workflows.placeOf(sourceId).in === "ducky",
            ),
          );
        // The page does not show a bot that has another kind now, so the owner could not
        // remove it.
        if ((workflow.review ?? []).length > reviewers)
          workflows.save({
            ...workflow,
            review: chosen.length ? chosen.map((bot) => bot.id) : undefined,
          });
      }
      limits.save(request);
      return ok();
    },
  },
];
