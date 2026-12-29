import { type Agent } from "./schema/agents.ts";
import { provider, type Provider, type ToolRef } from "./schema/tools.ts";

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

// The tool of an agent, whose `provider` can also name its model. Undefined when nobody
// knows it, because an account must never pass for a tool.
export const providerOf = (
  agent: Pick<Agent, "provider" | "unknownTool">,
): Provider | undefined =>
  agent.unknownTool
    ? undefined
    : provider.safeParse(agent.provider.split("/")[0]).data;
