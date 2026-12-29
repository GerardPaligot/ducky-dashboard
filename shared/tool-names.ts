import { type OrchestratorId, type Provider } from "./schema/tools.ts";

export type ToolNames = Record<string, Record<string, string>>;

// The names that each orchestrator gives to its tools. The server fills them from its last
// list, and the page from the snapshot, so each side has its own copy.
let names: ToolNames = {};

// Replaces all of them.
export const setToolNames = (all: ToolNames) => {
  names = all;
};

// Before the first list, or for a tool that is gone, its ID says enough.
export function toolName({
  orchestrator,
  provider,
}: {
  orchestrator: OrchestratorId;
  provider: Provider;
}): string {
  const known = names[orchestrator] ?? {};
  return Object.hasOwn(known, provider)
    ? known[provider]
    : provider.charAt(0).toUpperCase() + provider.slice(1);
}
