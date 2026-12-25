import { finishedRequest } from "../../shared/schema/progress.ts";
import { agentGone, notListed } from "../messages.ts";
import { describeAgents } from "../orchestrators/index.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const finished: Routes = ({ directory, progress }) => [
  {
    method: "POST",
    path: "/api/finished",
    async answer({ value }) {
      const { data } = finishedRequest.safeParse(value);
      if (!data) return refuse(400, "Refresh the page, then choose the agent.");
      const { agentId, updatedAt } = data;
      if (!data.finished) {
        progress.unmark(agentId);
        return ok();
      }
      const catalog = await directory();
      const agent = (await describeAgents(catalog)).find(
        (a) => a.id === agentId,
      );
      if (!agent) return notListed(catalog, agentGone);
      if (agent.status === "running" || agent.updatedAt !== updatedAt)
        return refuse(
          409,
          "This agent worked since you opened it. Check it again, then mark it.",
        );
      progress.mark(agentId, updatedAt);
      return ok();
    },
  },
];
