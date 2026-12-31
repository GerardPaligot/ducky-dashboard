import { computerOf } from "../../shared/places.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { toolsOn } from "../../shared/schema/computers.ts";
import { action } from "../../shared/schema/runs.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { agentGone, notListed, unconfirmed } from "../messages.ts";
import { describeAgents } from "../orchestrators/index.ts";
import { type Context } from "../context.ts";
import { homeOf } from "../located.ts";
import { ok, refuse, type Routes } from "../route.ts";
import { startRun } from "../runs.ts";

// An agent of another computer, as the page shows it. Open changes nothing and asks its tool
// again, so it needs no list from now: a conversation or a pairing that is gone then gets its
// own reason, and a slow computer does not hold the button.
function shownThere(
  { projects, services: { computers, orchestrators } }: Context,
  id: string,
): Agent | undefined {
  const computer = computerOf(id);
  const saved = computers?.on().find((c) => c.id === computer);
  if (!saved) return;
  for (const { id: orchestrator, open, stop } of orchestrators) {
    if (!toolsOn(saved).includes(orchestrator)) continue;
    const last = computers!.lastOf(orchestrator, saved.id)?.inventory;
    const agent = last?.agents.find((a) => a.id === id);
    const workspace = last?.workspaces.find((w) => w.path === agent?.path);
    if (!agent || !workspace) continue;
    const sourceId = homeOf(projects, workspace.root);
    // A tool also lists the projects that are not in Ducky.
    if (projects.enabled().has(sourceId))
      return {
        ...{ ...agent, orchestrator, sourceId },
        ...{ canOpen: !!open, canStop: !!stop },
        workspace: { id: workspace.path, name: workspace.name },
      };
  }
}

export const runs: Routes = (ducky) => [
  {
    method: "POST",
    path: "/api/action",
    async answer(call) {
      const { data } = action.safeParse(call.value);
      if (!data) return refuse(400, "Invalid agent or instruction.");
      const askedAt = new Date().toISOString();
      if (data.type === "start") {
        const catalog = await ducky.directory();
        call.failure = unconfirmed(orchestratorNames[data.orchestrator]);
        return startRun(ducky, catalog, data, askedAt);
      }
      const { type, id } = data;
      let agent = type === "open" ? shownThere(ducky, id) : undefined;
      if (!agent) {
        const catalog = await ducky.directory();
        agent = (await describeAgents(catalog)).find((a) => a.id === id);
        if (!agent) return notListed(catalog, agentGone);
      }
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
