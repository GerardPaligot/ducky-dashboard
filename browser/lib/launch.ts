import { z } from "zod";
import { openedTerminal } from "../../shared/launches.ts";
import {
  assignment,
  type ApprovedLaunch,
  type Assignment,
} from "../../shared/schema/launch.ts";
import { type Start } from "../../shared/schema/snapshot.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { client } from "./client.ts";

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

// The bots that review this task whatever it changes, and those that the owner turned on by
// hand, whom only a rule can still skip.
export type Choices = { always?: string[]; byHand?: string[] };

// What the lists show of a start before its agent is there.
export const startOf = (
  title: string,
  { bot, orchestrator, projectId, provider, taskId }: ApprovedLaunch,
): Start => ({
  ...{ title, orchestrator, projectId, provider, taskId },
  botId: bot?.id,
});

// A refused request can mean that the accounts in the form are out of date.
export const refreshAccounts = () =>
  Promise.all(
    ["accounts", "setups", "stand-ins"].map((name) =>
      client.invalidateQueries({ queryKey: [name] }),
    ),
  );

// What to add to a notice when an agent may use another account.
export const accountWarning = (changed: boolean, tool: OrchestratorId) =>
  changed
    ? `. Ducky cannot confirm its account, because the account changed or could not be checked in ${orchestratorNames[tool]}`
    : "";

// Whether a start is over. Nobody can read what an agent in a terminal does, so nothing else
// will confirm it.
export const isStarted = ({
  status,
  terminal,
}: Pick<Assignment, "status" | "terminal">) =>
  status === "started" || !!terminal;

// The same for the answer to a run or a message, which has no launch.
export const warningIn = (body: unknown, tool: OrchestratorId) =>
  accountWarning(
    !!launched.pick({ accountChanged: true }).safeParse(body).data
      ?.accountChanged,
    tool,
  );

export const runNotice = (body: unknown, tool: OrchestratorId) =>
  (body as { terminal?: boolean } | undefined)?.terminal
    ? openedTerminal(tool)
    : "Run started" + warningIn(body, tool);

// Without an answer, a later state proved that it started.
export const launchNotice = (launched?: Launched, sent = "Agent launched") => {
  if (!launched) return sent;
  const { status, orchestrator, accountChanged, terminal } = launched;
  return status === "started"
    ? sent + accountWarning(accountChanged, orchestrator)
    : terminal
      ? openedTerminal(orchestrator)
      : `Launch ${status}. Check ${orchestratorNames[orchestrator]}.`;
};
