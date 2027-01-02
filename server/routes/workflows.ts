import { exists } from "../computers/disk.ts";
import { codeName } from "../../services/index.ts";
import { chiefOf } from "../../shared/blocked.ts";
import { noChooser } from "../../shared/reviewer-choice.ts";
import { type TaskReview } from "../../shared/schema/local.ts";
import {
  folderRequest,
  workflowRequest,
  type ProjectStart,
} from "../../shared/schema/workflows.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { hasCode } from "../../shared/tasks.ts";
import { noDefaultBranch, startBranch } from "../orchestrators/index.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { explain } from "../sources/problems.ts";
import { notPlain } from "../team.ts";
import { notInDucky } from "../messages.ts";
import { setStacking } from "./stacks.ts";

export const workflows: Routes = (ducky) => [
  {
    method: "GET",
    path: "/api/projects/:id/start",
    async answer({ params }) {
      const found = await ducky.findProject(params.id);
      if ("status" in found) return found;
      const base = await startBranch(
        ducky.services.git,
        found.project.root,
        hasCode(found.project),
      );
      return base
        ? ok({ base } satisfies ProjectStart)
        : refuse(409, noDefaultBranch(hasCode(found.project)));
    },
  },
  {
    // Only the form of a rule asks for it.
    method: "GET",
    path: "/api/projects/:id/merged",
    owned: true,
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
    owned: true,
    answer({ params: { id } }) {
      if (!ducky.workflows.run(id))
        return refuse(404, "This workflow is no longer available.");
      return ok({
        reviews: ducky.local.reviews(id),
        findings: ducky.local.findings(id),
        reports: ducky.local.reports(id),
        proof: ducky.local.proof(id),
      } satisfies TaskReview);
    },
  },
  {
    // The page names the work, and never a path.
    method: "POST",
    path: "/api/workflows/folder",
    access: { only: "mac", refusal: "Open this folder on your Mac." },
    async answer(call) {
      const { openFolder } = ducky.services;
      if (!openFolder)
        return refuse(
          409,
          "This computer cannot show a folder. Copy its path instead.",
        );
      const { data } = folderRequest.safeParse(call.value);
      const path = data && ducky.workflows.run(data.id)?.local?.end?.path;
      if (!path || !(await exists(ducky.services.disk, path)))
        return refuse(404, "This folder is not on this Mac any more.");
      call.failure = "This Mac did not open the folder.";
      await openFolder(path);
      return ok();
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
      if (request.type === "stacking") return setStacking(ducky, request);
      if (request.type === "refining") {
        const { on, sourceId } = request;
        if (!ducky.projects.enabled().has(sourceId))
          return refuse(403, notInDucky);
        workflows.setRefining(sourceId, on);
        return ok();
      }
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
        const { chooses, sourceId } = place;
        const { final } = workflowOf(workflows.list(), sourceId);
        // The other settings of a project whose Chief of Staff left can still be saved.
        if (
          chooses === "lead" &&
          workflows.placeOf(sourceId).chooses !== "lead" &&
          !isTeamId(sourceId) &&
          !chiefOf(ducky.bots.list(), sourceId, final)
        )
          return refuse(409, noChooser);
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
