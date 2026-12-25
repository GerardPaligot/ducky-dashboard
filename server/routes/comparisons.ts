import {
  comparisonStart,
  keptRequest,
} from "../../shared/schema/comparisons.ts";
import { agentGone, notListed } from "../messages.ts";
import { describeAgents, startCommit } from "../orchestrators/index.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const comparisons: Routes = ({ directory, findProject, projects }) => [
  {
    method: "GET",
    path: "/api/projects/:id/start",
    async answer({ params }) {
      const found = await findProject(params.id);
      if ("status" in found) return found;
      const start = await startCommit(found.project.sourceId);
      return start
        ? ok(comparisonStart.parse(start))
        : refuse(409, "Set origin/HEAD before launching a worktree.");
    },
  },
  {
    method: "POST",
    path: "/api/kept",
    async answer({ value }) {
      const parsed = keptRequest.safeParse(value);
      if (!parsed.success) return refuse(400, "Check the task and the agent.");
      const { agentId } = parsed.data;
      if (agentId) {
        const catalog = await directory();
        const agents = await describeAgents(catalog);
        if (!agents.some((a) => a.id === agentId))
          return notListed(catalog, agentGone);
      }
      projects.keep(parsed.data);
      return ok();
    },
  },
];
