import { z } from "zod";
import { authorOffer } from "../../shared/schema/conflicts.ts";
import { orchestratorId } from "../../shared/schema/tools.ts";
import { findAuthor } from "../launch-agents.ts";
import { ok, refuse, type Routes } from "../route.ts";

const wanted = z.object({
  pr: z.coerce.number().int().positive(),
  orchestrator: orchestratorId.optional(),
});

export const conflicts: Routes = ({ findProject, projects, services }) => [
  {
    method: "GET",
    path: "/api/projects/:id/author",
    async answer({ params, query }) {
      const { data } = wanted.safeParse(Object.fromEntries(query));
      if (!data) return refuse(400, "Choose a pull request.");
      const found = await findProject(params.id);
      if ("status" in found) return found;
      const { catalog, project } = found;
      const pr = await services.readOpenPR(project.repository, data.pr);
      if (!pr) return refuse(404, "This pull request is not open.");
      return ok(
        authorOffer.parse(
          await findAuthor(services, projects, project, catalog, pr),
        ),
      );
    },
  },
];
