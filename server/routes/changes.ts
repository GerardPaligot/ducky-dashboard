import { readChanges, readPatch } from "../changes.ts";
import { expandHome } from "../config.ts";
import { agentGone } from "../messages.ts";
import { describeAgents } from "../orchestrators/index.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const changes: Routes = ({ services, view }) => [
  {
    method: "GET",
    path: "/api/changes",
    async answer({ query }) {
      const id = query.get("id");
      const file = query.get("file");
      const agent = (await describeAgents(await view())).find(
        (a) => a.id === id,
      );
      if (!agent?.cwd) return refuse(404, agentGone);
      const cwd = expandHome(agent.cwd);
      const changes = await (
        file
          ? readPatch(services.git, cwd, file)
          : readChanges(services.git, cwd)
      ).catch(() => null);
      if (changes === null)
        return refuse(502, "Git could not read this agent's checkout.");
      return changes
        ? ok(changes)
        : refuse(404, "This file has no changes any more.");
    },
  },
];
