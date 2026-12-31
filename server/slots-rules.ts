// What the starts and the messages of Ducky keep of the agent that they are about, and until
// when one waits.
import { askOf } from "../shared/final.ts";
import { accountOn, computerOf, idOf } from "../shared/places.ts";
import { type Check } from "../shared/schema/checks.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { isSuspended } from "../shared/waiting.ts";
import { type Projects } from "./services.ts";
import { type Launcher } from "./slots.ts";
import { type Listener } from "./talking.ts";

// The account of an agent, with its computer in front. Its ID there can be the one of another
// account of this Mac.
export const thereOf = (agentId: string, account: string | undefined) =>
  account && accountOn(computerOf(agentId), idOf(account));

// The conversation of a task, which keeps the account that it started with.
export const heardBy = (
  { agentId, launch }: Listener,
  projects: Projects,
): Launcher => ({
  ...{ orchestrator: launch.orchestrator, provider: launch.provider! },
  model: launch.model,
  account: thereOf(agentId, projects.agentAccount(agentId) ?? launch.account),
});

// What makes a launch a message to that conversation, which keeps its account and its model.
export const toTalk = ({ agentId, launch }: Listener) => ({
  ...{ existingAgentId: agentId, orchestrator: launch.orchestrator },
  provider: launch.provider!,
  ...{ account: undefined, model: undefined, reasoning: undefined },
});

// The reviewer that a final check asked for a proof. What the owner wrote goes to who fixes
// the work.
export const reviewerAsked = (
  { next }: Pick<Run, "next">,
  check: Check,
  { text }: { text?: string },
) => {
  const id = text === undefined ? askOf(check)?.reviewer : undefined;
  return id ? next.review?.find((r) => r.requestId === id) : undefined;
};

// Until when an account that was almost used, a missing tool or a silent computer held it
// back.
export const heldUntil = (
  {
    heldUntil,
    state,
  }: { heldUntil?: string; state: Parameters<typeof isSuspended>[0] },
  now: number,
) => (isSuspended(state) ? now : Date.parse(heldUntil ?? "") || 0);
