import { useQuery } from "@tanstack/react-query";
import {
  toolAnswer,
  type OrchestratorId,
  type Tool,
  type ToolRef,
} from "../../shared/schema/tools.ts";
import { goneTool } from "../../shared/tool-names.ts";
import { client } from "./client.ts";
import { read, send } from "./connection.ts";
import { refreshAccounts } from "./launch.ts";

const keyOf = (orchestrator: OrchestratorId) => ["tools", orchestrator];

// The tools that an orchestrator can start, and why one cannot be used.
export const useTools = (orchestrator: OrchestratorId, enabled = true) =>
  useQuery({
    enabled,
    queryKey: keyOf(orchestrator),
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) =>
      read("/api/tools?" + new URLSearchParams({ orchestrator }), toolAnswer, {
        signal,
        failure: "Cannot load the tools.",
      }),
    select: ({ tools }) => tools,
  });

// Why this one cannot start. Undefined while nobody knows the list.
export function toolProblem(tools: Tool[] | undefined, ref: ToolRef) {
  if (!tools) return;
  const tool = tools.find((t) => t.id === ref.provider);
  return tool ? tool.problem : goneTool(ref);
}

// The owner changed something there. Gives the reason that stays, if any.
export async function checkTool(ref: ToolRef) {
  const answer = toolAnswer.parse(await send("/api/tools", ref));
  client.setQueryData(keyOf(ref.orchestrator), answer);
  void refreshAccounts();
  return toolProblem(answer.tools, ref);
}
