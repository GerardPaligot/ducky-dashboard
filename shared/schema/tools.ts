import { z } from "zod";
import { text } from "./basics.ts";
import { agentServices } from "../../services/index.ts";

export const orchestratorId = z.enum(agentServices().map((s) => s.id));

export type OrchestratorId = z.infer<typeof orchestratorId>;

export const orchestratorNames: Record<OrchestratorId, string> =
  Object.fromEntries(agentServices().map((s) => [s.id, s.name]));

// What an agent runs in, such as Claude Code. An orchestrator gives the ID, and Ducky has no
// list of them. The page calls it a provider.
export const provider = text.regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/);

export type Provider = string;

export const toolRef = z.object({ orchestrator: orchestratorId, provider });

export type ToolRef = z.infer<typeof toolRef>;

export const tool = z.object({
  id: provider,
  name: text,
  // Why it cannot be chosen.
  problem: text.optional(),
  // Its orchestrator could not say what it is, so no form offers it, but it is not gone.
  unread: z.literal(true).optional(),
});

export type Tool = z.infer<typeof tool>;

export const toolAnswer = z.object({ tools: z.array(tool) });
