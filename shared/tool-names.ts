import { type ComputerId } from "./places.ts";
import { type Agent } from "./schema/agents.ts";
import { type MissingPlugin } from "./schema/limits.ts";
import {
  orchestratorNames,
  provider,
  type Provider,
  type ToolRef,
} from "./schema/tools.ts";

export type ToolNames = Record<string, Record<string, string>>;

// The names that each orchestrator gives to its tools. The server fills them from its last
// list, and the page from the snapshot, so each side has its own copy.
let names: ToolNames = {};

// Replaces all of them.
export const setToolNames = (all: ToolNames) => {
  names = all;
};

// Before the first list, or for a tool that is gone, its ID says enough.
export function toolName({ orchestrator, provider }: ToolRef): string {
  const known = names[orchestrator] ?? {};
  return Object.hasOwn(known, provider)
    ? known[provider]
    : provider.charAt(0).toUpperCase() + provider.slice(1);
}

// The item of its notification, and the key of its card.
export const toolItem = ({
  account,
  computer,
  orchestrator,
  plugin,
  provider,
}: ToolRef & {
  account?: string;
  computer?: ComputerId;
  plugin?: Pick<MissingPlugin, "account" | "name">;
}) =>
  [
    `Tool:${orchestrator}/${provider}`,
    account && "/" + account,
    plugin && `/plugin/${plugin.name}/${plugin.account ?? ""}`,
    computer && "@" + computer,
  ]
    .filter(Boolean)
    .join("");

// Why nothing can start with a tool that its orchestrator does not list.
export const goneTool = (ref: ToolRef) =>
  `${orchestratorNames[ref.orchestrator]} does not have ${toolName(ref)} now. Install it or turn it on there, or choose another tool.`;

// The tool of an agent, whose `provider` can also name its model. Undefined when nobody
// knows it, because an account must never pass for a tool.
export const providerOf = (
  agent: Pick<Agent, "provider" | "unknownTool">,
): Provider | undefined =>
  agent.unknownTool
    ? undefined
    : provider.safeParse(agent.provider.split("/")[0]).data;
