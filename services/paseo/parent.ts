import { z } from "zod";
import { type Place } from "./at.ts";

const inspected = z.object({
  Id: z.string(),
  ParentAgentId: z.string().nullable(),
});

// The agent that started this one. Rejects when Paseo does not say it.
export async function parentOf(run: Place["run"], agentId: string) {
  // An ID can begin with a dash, and never becomes an option.
  const agent = inspected.parse(
    await run(["inspect", "--json", "--", agentId]),
  );
  // Paseo also takes the start of an ID.
  if (agent.Id !== agentId) throw Error("Paseo answered about another agent");
  return agent.ParentAgentId ?? undefined;
}
