import { z } from "zod";

// What an agent last wrote to the owner.
export const agentAnswer = z.object({
  // Absent when there is none.
  text: z.string().optional(),
  // False when the tool left something out: the end of the text, or a message that
  // may exist.
  whole: z.boolean(),
  // The agent has not finished, so this is not its final answer.
  working: z.boolean(),
});

export type AgentAnswer = z.infer<typeof agentAnswer>;
