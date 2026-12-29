import { codeName } from "../../services/index.ts";
import { type TaskReview } from "../../shared/schema/local.ts";
import {
  workflowRequest,
  type ProjectStart,
} from "../../shared/schema/workflows.ts";
import { startBranch } from "../orchestrators/index.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { explain } from "../sources/problems.ts";
import { notPlain } from "../team.ts";

export const workflows: Routes = (ducky) => [
  {
    method: "GET",
    path: "/api/projects/:id/start",
    async answer({ params }) {
      const found = await ducky.findProject(params.id);
      if ("status" in found) return found;
      const base = await startBranch(
        ducky.services.git,
        found.project.sourceId,
      );
      return base
        ? ok({ base } satisfies ProjectStart)
        : refuse(409, "Set origin/HEAD before launching a worktree.");
    },
  },
  {
    // Only the form of a rule asks for it.
    method: "GET",
    path: "/api/projects/:id/merged",
    async answer({ params }) {
      const found = await ducky.findProject(params.id);
      if ("status" in found) return found;
      try {
        return ok(
          await ducky.services.readMergedFiles(found.project.repository),
        );
      } catch (error) {
        return refuse(
          502,
          "Ducky could not read the merged pull requests. " +
            explain(codeName(found.project.repository), error),
        );
      }
    },
  },
  {
    // Only the panel of a task asks for them, because they can be long.
    method: "GET",
    path: "/api/workflows/:id/findings",
    answer({ params: { id } }) {
      if (!ducky.workflows.run(id))
        return refuse(404, "This workflow is no longer available.");
      return ok({
        reviews: ducky.local.reviews(id),
        findings: ducky.local.findings(id),
      } satisfies TaskReview);
    },
  },
  {
    method: "POST",
    path: "/api/workflows",
    answer({ value }) {
      const { workflowEngine, workflows } = ducky;
      const parsed = workflowRequest.safeParse(value);
      if (!parsed.success)
        return refuse(400, "Check the bots of this workflow, then save again.");
      const request = parsed.data;
      if (
        request.type !== "save" &&
        request.type !== "rule" &&
        request.type !== "place"
      )
        return workflowEngine.handle(request);
      const answer = notPlain(ducky, { on: "workflow", request });
      if (answer) return answer;
      if (request.type === "save") workflows.save(request.workflow);
      else if (request.type === "place") {
        const { type: _, ...place } = request;
        workflows.savePlace(place);
      } else {
        const { botId, rule, sourceId } = request;
        if (rule) workflows.saveRule({ sourceId, botId, ...rule });
        else workflows.removeRule(botId);
      }
      return ok();
    },
  },
];
