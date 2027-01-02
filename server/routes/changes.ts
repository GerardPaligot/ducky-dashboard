import { readChanges, readPatch } from "../changes.ts";
import { expandHome } from "../config.ts";
import { agentGone } from "../messages.ts";
import { describeAgents } from "../orchestrators/index.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const changes: Routes = ({
  designs,
  projects,
  services,
  view,
  workflows,
}) => [
  {
    method: "GET",
    path: "/api/changes",
    owned: true,
    async answer({ query }) {
      const id = query.get("id");
      const file = query.get("file");
      const catalog = await view();
      const agent = (await describeAgents(catalog)).find((a) => a.id === id);
      if (!agent?.cwd) return refuse(404, agentGone);
      const cwd = expandHome(agent.cwd);
      const root = catalog.workspaces.get(agent.workspace?.id ?? "")?.root;
      const alone = catalog.sources.find((s) => s.project.id === root)?.alone;
      // The designer and the builder of a task share a worktree.
      const early = [
        ...workflows.early(),
        // Once the builder started, only its run knows if the branch has the merged code.
        ...designs.early().filter((d) => !workflows.run(d.build.requestId)),
      ].find(
        ({ id }) =>
          agent.workspace &&
          projects.assignment(id)?.workspaceId === agent.workspace.id,
      )?.early;
      const known = { alone, early };
      const changes = await (
        file
          ? readPatch(services.git, cwd, file, known)
          : readChanges(services, cwd, known)
      ).catch(() => null);
      if (changes === null)
        return refuse(502, "Git could not read this agent's checkout.");
      return changes
        ? ok(changes)
        : refuse(404, "This file has no changes any more.");
    },
  },
];
