import { useQuery } from "@tanstack/react-query";
import {
  toolAnswer,
  type OrchestratorId,
  type Tool,
  type ToolRef,
} from "../../shared/schema/tools.ts";
import { type ComputerId } from "../../shared/places.ts";
import { computerCheck } from "../../shared/schema/computers.ts";
import { goneTool } from "../../shared/tool-names.ts";
import { client } from "./client.ts";
import { read, send } from "./connection.ts";
import { refreshAccounts } from "./launch.ts";
import { type MissingTool } from "../../shared/state/missingTools.ts";

const keyOf = (orchestrator: OrchestratorId, computer?: ComputerId) => [
  "tools",
  orchestrator,
  computer,
];

// The tools that an orchestrator can start, and why one cannot be used.
export const useTools = (
  orchestrator: OrchestratorId,
  enabled = true,
  computer?: ComputerId,
) =>
  useQuery({
    enabled,
    queryKey: keyOf(orchestrator, computer),
    staleTime: 60_000,
    retry: false,
    queryFn: ({ signal }) =>
      read(
        "/api/tools?" +
          new URLSearchParams({ orchestrator, ...(computer && { computer }) }),
        toolAnswer,
        {
          signal,
          failure: "Cannot load the tools.",
        },
      ),
    select: ({ tools }) => tools,
  });

// Why this one cannot start. Undefined while nobody knows the list.
export function toolProblem(tools: Tool[] | undefined, ref: ToolRef) {
  if (!tools) return;
  const tool = tools.find((t) => t.id === ref.provider);
  return tool ? tool.problem : goneTool(ref);
}

// Asks another computer again. Gives what is wrong there, if anything is.
export async function checkComputer(id: ComputerId) {
  const { items } = computerCheck.parse(
    await send("/api/computers/check", { id }),
  );
  void client.invalidateQueries({ queryKey: ["computers"] });
  return items.flatMap((i) => (i.ok ? [] : (i.help ?? i.what))).join(" ");
}

// The owner changed something there. Gives the reason that stays, if any.
export async function checkTool({
  account,
  bot,
  computer,
  plugin,
  ...ref
}: MissingTool["tool"]) {
  const answer = toolAnswer.parse(
    await send("/api/tools", {
      ...{ ...ref, account, bot, computer },
      plugin: plugin && { name: plugin.name, account: plugin.account },
    }),
  );
  // A missing account of one bot says nothing about the tool.
  if (!account && !plugin)
    client.setQueryData(keyOf(ref.orchestrator, computer), answer);
  void refreshAccounts();
  return toolProblem(answer.tools, ref);
}
