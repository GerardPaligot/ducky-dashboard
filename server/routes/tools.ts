import { z } from "zod";
import { computerId, type ComputerId } from "../../shared/places.ts";
import { accountId, lacksAccount } from "../../shared/schema/accounts.ts";
import {
  orchestratorId,
  orchestratorNames,
  toolRef,
  type OrchestratorId,
  type Tool,
} from "../../shared/schema/tools.ts";
import { missingPlugin } from "../../shared/schema/limits.ts";
import { anyThere } from "../accounts-there.ts";
import { nameIn } from "../elsewhere.ts";
import { ok, refuse, type Routes } from "../route.ts";

export const tools: Routes = ({ bots, services }) => {
  // `change` is for what a start learned about one of them.
  async function list(
    id: OrchestratorId,
    computer?: ComputerId,
    change = (tool: Tool) => tool,
  ) {
    try {
      const tools = await services.tools!.list(id, computer);
      return ok({ tools: tools.map(change) });
    } catch {
      return refuse(
        502,
        `Ducky could not read the tools of ${orchestratorNames[id]}${computer ? ` on ${nameIn(services, computer)}` : ""}. Check that it is running.`,
      );
    }
  }
  const isKnown = (id?: OrchestratorId) =>
    services.orchestrators.some((o) => o.id === id);
  return [
    {
      method: "GET",
      path: "/api/tools",
      async answer({ query }) {
        const { data } = orchestratorId.safeParse(query.get("orchestrator"));
        if (!data || !isKnown(data))
          return refuse(400, "Choose a configured orchestrator.");
        const { data: computer } = computerId.safeParse(query.get("computer"));
        return list(data, computer);
      },
    },
    {
      // The owner changed something there.
      method: "POST",
      path: "/api/tools",
      // It reads the list of that tool itself, and nothing else changes outside Ducky.
      touches: "ducky",
      async answer({ value }) {
        const { data } = toolRef
          .extend({
            computer: computerId.optional(),
            // The one that is missing there.
            account: accountId.optional(),
            // The bot that waits for it.
            bot: z.uuid().optional(),
            // The plugin that is missing there, with the account of its starts.
            plugin: missingPlugin
              .pick({ name: true, account: true })
              .optional(),
          })
          .strict()
          .safeParse(value);
        if (!data || !isKnown(data.orchestrator))
          return refuse(400, "Choose a tool.");
        const { account, bot: id, computer, plugin, ...ref } = data;
        const bot = bots.list().find((b) => b.id === id)?.name;
        let lost: string | undefined;
        try {
          lost = await services.tools!.again(ref, computer, plugin);
        } catch {
          return refuse(
            502,
            `Ducky could not check the plugin ${plugin?.name} on ${nameIn(services, computer)}. Try again in a minute.`,
          );
        }
        const found =
          account && computer
            ? await anyThere(services, ref, account, computer, { bot })
            : undefined;
        const lacks =
          found && "problem" in found && lacksAccount(found.state)
            ? found.problem
            : lost;
        return list(ref.orchestrator, computer, (tool) =>
          lacks && tool.id === ref.provider
            ? { ...tool, problem: lacks }
            : tool,
        );
      },
    },
  ];
};
