import {
  orchestratorNames,
  type OrchestratorId,
  type ToolRef,
} from "../../../shared/schema/tools.ts";
import { toolsThere } from "../data/computers.ts";
import { pluginProblem, tools as known } from "../data/tools.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { changed } from "../state.ts";

function listOf(orchestrator: OrchestratorId) {
  if (!(orchestrator in orchestratorNames))
    throw new Refusal(400, "Choose a configured orchestrator.");
  return { tools: known[orchestrator] };
}

export const tools: Route[] = [
  {
    method: "GET",
    path: "/api/tools",
    answer: ({ query }) =>
      query.get("computer")
        ? { tools: toolsThere }
        : listOf(query.get("orchestrator") as OrchestratorId),
  },
  {
    // Nothing changes in the demo, so what is missing stays missing.
    method: "POST",
    path: "/api/tools",
    answer({ value }: Call<ToolRef & { plugin?: { name: string } }>) {
      changed();
      const { tools } = listOf(value.orchestrator);
      const lost =
        value.plugin && pluginProblem(value, value.plugin.name, "build");
      return {
        tools: tools.map((tool) =>
          lost && tool.id === value.provider
            ? { ...tool, problem: lost.reason }
            : tool,
        ),
      };
    },
  },
];
