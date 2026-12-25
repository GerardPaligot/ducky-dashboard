import { action } from "../../shared/schema/runs.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { agentGone, notListed, unconfirmed } from "../messages.ts";
import { describeAgents } from "../orchestrators/index.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { startRun } from "../runs.ts";

export const runs: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/action",
    async answer(call) {
      const { data } = action.safeParse(call.value);
      if (!data) return refuse(400, "Invalid agent or instruction.");
      const askedAt = new Date().toISOString();
      const catalog = await ducky.directory();
      if (data.type === "start") {
        call.failure = unconfirmed(orchestratorNames[data.orchestrator]);
        return startRun(ducky, catalog, data, askedAt);
      }
      const { type, id } = data;
      const agent = (await describeAgents(catalog)).find((a) => a.id === id);
      if (!agent) return notListed(catalog, agentGone);
      const name = orchestratorNames[agent.orchestrator];
      call.failure = unconfirmed(name);
      const act = ducky.services.orchestrators.find(
        (o) => o.id === agent.orchestrator,
      )?.[type];
      if (!act)
        return refuse(
          409,
          `${name} does not support ${type === "stop" ? "stopping" : "opening"} an agent from Ducky.`,
        );
      await act(agent);
      return ok({ id });
    },
  },
];
