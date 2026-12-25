import { z } from "zod";
import { assignment, type LaunchRequest } from "../../shared/schema/launch.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { client } from "./client.ts";
import { Refused, send } from "./connection.ts";

export type Launch = LaunchRequest & { prompt: string };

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

const refused = "Launch unconfirmed.";

export async function launch(value: Launch): Promise<Launched> {
  const answer = await send("/api/launch", value, refused).catch((error) => {
    // The form must show where the agent can work and who posts now.
    if (error instanceof Refused && error.status === 409)
      for (const name of ["worktree", "author", "commenter"])
        client.invalidateQueries({ queryKey: [name] });
    throw error;
  });
  const result = launchedOf(answer);
  if (!result) throw new Error(refused);
  return result;
}

// A refused request can mean that the accounts in the form are out of date.
export const refreshAccounts = () =>
  client.invalidateQueries({ queryKey: ["accounts"] });

// What to add to a notice when an agent may use another account.
export const accountWarning = (changed: boolean, tool: OrchestratorId) =>
  changed
    ? `. Ducky cannot confirm its account, because the account changed or could not be checked in ${orchestratorNames[tool]}`
    : "";

export const launchNotice = (
  { status, orchestrator, accountChanged }: Launched,
  sent = "Agent launched",
) =>
  status === "started"
    ? sent + accountWarning(accountChanged, orchestrator)
    : `Launch ${status}. Check ${orchestratorNames[orchestrator]}.`;
