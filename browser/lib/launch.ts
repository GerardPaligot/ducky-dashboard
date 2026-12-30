import { z } from "zod";
import { assignment } from "../../shared/schema/launch.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { client } from "./client.ts";

const launched = z.object({
  assignment: assignment.pick({ status: true, orchestrator: true }),
  accountChanged: z.boolean().optional(),
});

// What Ducky answered to a launch that it did not refuse.
export type Launched = z.infer<typeof launched>["assignment"] & {
  accountChanged: boolean;
};

export function launchedOf(answer: unknown): Launched | undefined {
  const { data } = launched.safeParse(answer);
  return data && { ...data.assignment, accountChanged: !!data.accountChanged };
}

// The bots that review this task whatever it changes, and those that the owner turned on by
// hand, whom only a rule can still skip.
export type Choices = { always?: string[]; byHand?: string[] };

// A refused request can mean that the accounts in the form are out of date.
export const refreshAccounts = () =>
  client.invalidateQueries({ queryKey: ["accounts"] });

// What to add to a notice when an agent may use another account.
export const accountWarning = (changed: boolean, tool: OrchestratorId) =>
  changed
    ? `. Ducky cannot confirm its account, because the account changed or could not be checked in ${orchestratorNames[tool]}`
    : "";

// Without an answer, a later state proved that it started.
export const launchNotice = (launched?: Launched, sent = "Agent launched") => {
  if (!launched) return sent;
  const { status, orchestrator, accountChanged } = launched;
  return status === "started"
    ? sent + accountWarning(accountChanged, orchestrator)
    : `Launch ${status}. Check ${orchestratorNames[orchestrator]}.`;
};
