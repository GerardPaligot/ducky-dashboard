import { z } from "zod";
import { type DesignRequest } from "../../shared/schema/designs.ts";
import { openedTerminal } from "../../shared/launches.ts";
import { assignment, type ApprovedLaunch } from "../../shared/schema/launch.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { client } from "./client.ts";
import { Refused, send } from "./connection.ts";

const launched = z.object({
  assignment: assignment.pick({
    ...{ status: true, orchestrator: true, terminal: true },
  }),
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

async function start(path: string, value: unknown): Promise<Launched> {
  const answer = await send(path, value, refused).catch((error) => {
    // The form must show where the agent can work and who posts now.
    if (error instanceof Refused && error.status === 409)
      for (const name of ["worktree", "author", "commenter", "base"])
        client.invalidateQueries({ queryKey: [name] });
    throw error;
  });
  const result = launchedOf(answer);
  if (!result) throw new Error(refused);
  return result;
}

// The bots that review this task whatever it changes, and those that the owner turned on by
// hand, whom only a rule can still skip.
export type Choices = { always?: string[]; byHand?: string[] };

export const launch = (value: ApprovedLaunch & Choices) =>
  start("/api/launch", value);

// Starts the designer. The builder waits until the owner approves the design.
export const startDesign = (
  request: Omit<ApprovedLaunch, "workflow">,
  build: ApprovedLaunch,
  choices?: Choices,
) =>
  start("/api/designs", {
    type: "start",
    request,
    ...{ build, ...choices },
  } satisfies DesignRequest);

// Starts the teammate who challenges a design.
export const challengeDesign = (
  id: string,
  request: Omit<ApprovedLaunch, "workflow">,
) =>
  start("/api/designs", {
    type: "challenge",
    id,
    request,
  } satisfies DesignRequest);

// A refused request can mean that the accounts in the form are out of date.
export const refreshAccounts = () =>
  client.invalidateQueries({ queryKey: ["accounts"] });

// What to add to a notice when an agent may use another account.
export const accountWarning = (changed: boolean, tool: OrchestratorId) =>
  changed
    ? `. Ducky cannot confirm its account, because the account changed or could not be checked in ${orchestratorNames[tool]}`
    : "";

export const launchNotice = (
  { status, orchestrator, accountChanged, terminal }: Launched,
  sent = "Agent launched",
) =>
  status === "started"
    ? sent + accountWarning(accountChanged, orchestrator)
    : terminal
      ? openedTerminal(orchestrator)
      : `Launch ${status}. Check ${orchestratorNames[orchestrator]}.`;
