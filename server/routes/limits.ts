import { limitRequest } from "../../shared/schema/limits.ts";
import { botsAt, workflowOf } from "../../shared/workflows.ts";
import { notInDucky } from "../messages.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { notPlain } from "../team.ts";

export const limits: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/limits",
    answer({ value }) {
      const { bots, limits, projects, workflows } = ducky;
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
        const answer = notPlain(ducky, { on: "reviewers", request });
        if (answer) return answer;
        const { reviewers, sourceId } = request;
        const workflow = workflowOf(workflows.list(), sourceId);
        const chosen = botsAt("review", workflow, bots.list());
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
