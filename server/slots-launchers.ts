import { openBlock } from "../shared/blocked.ts";
import { askOf, checkState, lastCheck } from "../shared/final.ts";
import { fixOf } from "../shared/improvements.ts";
import { firstOf } from "../shared/launch.ts";
import { accountOn, computerOf, idOf } from "../shared/places.ts";
import { openChoice } from "../shared/reviewer-choice.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { type Block } from "../shared/schema/blocks.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type Check } from "../shared/schema/checks.ts";
import { type Harnesses, skillIn } from "../shared/harness.ts";
import { openingOf } from "../shared/skills.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { reviewersOfRun } from "../shared/workflows-runs.ts";
import { chiefFor, launchAt } from "./blocks.ts";
import { type Projects } from "./services.ts";
import { type Start } from "./starts.ts";
import { type Stores } from "./storage/index.ts";
import { type Listener } from "./talking.ts";

// What says the account of a new agent. Undefined for a message to the agent that wrote the
// code, which keeps its own.
export type Launcher =
  | (Pick<
      LaunchRequest,
      "account" | "bot" | "model" | "orchestrator" | "provider"
    > & {
      profile?: LaunchRequest["profile"];
      // It names the skill that the agent starts with.
      prompt?: string;
      // The prompt is compared at the start with the one of now.
      compared?: true;
      // The owner asked for it, so no account holds it back.
      byOwner?: true;
    })
  | undefined;

// With the mark of a reviewer that was skipped, and that the owner started anyway. Not of one
// that the Chief of Staff brought back.
export const withOwner = <T extends NonNullable<Launcher>>(
  { skipped }: Run,
  requestId: string,
  launcher: T,
): T =>
  skipped?.anyway?.includes(requestId)
    ? { ...launcher, byOwner: true }
    : launcher;

// The account of an agent, with its computer in front. Its ID there can be the one of another
// account of this Mac.
const thereOf = (agentId: string, account: string | undefined) =>
  account && accountOn(computerOf(agentId), idOf(account));

// The blocked agent, which keeps its account. Undefined for the one that wrote the code, as
// for its other messages.
export function answeredBy(
  run: Run,
  { launch, step }: Pick<Block, "launch" | "step">,
  projects: Projects,
): Launcher {
  const { agentId, existingAgentId, account, model, orchestrator, provider } =
    launchAt(run, step, projects, launch) ?? {};
  if (!agentId || existingAgentId || ["code", "commit", "open"].includes(step))
    return;
  return {
    ...{ orchestrator: orchestrator!, provider: provider!, model },
    account: thereOf(agentId, projects.agentAccount(agentId) ?? account),
  };
}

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

// A bot that starts, which the reason of a missing account names.
export const asLauncher = (bot: Bot | undefined): Launcher =>
  bot && {
    ...bot.settings,
    bot: { id: bot.id, instructions: bot.instructions },
  };

// The agents that the step of a run still has to start.
export function toStart(
  run: Run,
  stores: Pick<Stores, "bots" | "projects" | "workflows">,
): Launcher[] {
  const { projects } = stores;
  const { next, settled = 0, state } = run;
  if (state.kind !== "waiting") return [];
  const missing = ({ requestId }: { requestId: string }) =>
    !projects.assignment(requestId);
  // Nothing else starts while its agent is blocked.
  const blocked = openBlock(run);
  if (blocked) {
    const { block, state } = blocked;
    if (state.kind === "looking")
      return missing({ requestId: block.id })
        ? [asLauncher(chiefFor(stores, run))]
        : [];
    return state.kind === "sent" && missing(state)
      ? [answeredBy(run, block, projects)]
      : [];
  }
  // No reviewer starts before the answer about them.
  const choice = openChoice(run);
  if (choice)
    return missing({ requestId: choice.id })
      ? [asLauncher(chiefFor(stores, run))]
      : [];
  const { local, open, fix, conflicts } = next;
  switch (state.step) {
    case "code":
      return [];
    case "commit":
      return local && !projects.publication(local.requestId) ? [undefined] : [];
    case "open":
      return open && !projects.publication(open.requestId) ? [undefined] : [];
    case "review": {
      // In Ducky, the first findings can go out before the last reviewer ended.
      const send = local && run.local?.sends?.at(-1);
      return [
        ...reviewersOfRun(run)
          .filter(missing)
          .map((r) => withOwner(run, r.requestId, r)),
        ...(fix && send && !send.failed && missing(send)
          ? [launcherOf(fix)]
          : []),
      ];
    }
    case "fix": {
      // In Ducky, each message to who fixes the findings has its own ID.
      const requestId = local
        ? run.local?.sends?.at(-1)?.requestId
        : fixOf(run);
      return fix && requestId && missing({ requestId })
        ? [launcherOf(fix)]
        : [];
    }
    case "update": {
      const send = run.early?.sends?.at(-1);
      return send && missing(send) ? [launcherOf(next.update?.[send.by])] : [];
    }
    case "final": {
      const last = lastCheck(run);
      const at = last && checkState(last);
      if (at?.kind === "checking")
        return missing(last!) ? [next.final!.check] : [];
      return at?.kind === "sent" && missing(at)
        ? [
            launcherOf(
              reviewerAsked(run, last!, at) ??
                next.final![at.to] ??
                next.final!.author,
            ),
          ]
        : [];
    }
    case "conflicts": {
      // A fix that is not settled goes on.
      const started = (conflicts?.requestIds ?? []).filter((id) =>
        projects.assignment(id),
      );
      return started.length > settled ? [] : [launcherOf(conflicts)];
    }
  }
}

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

// Without a bot, the step is a message to the agent that wrote the code.
export const launcherOf = (step: Launcher) => (step?.bot ? step : undefined);

// The first launch of a planned start. The owner can answer that it starts as it was approved,
// and Ducky wrote the prompt of a split and of a bot with a job of the owner, so nobody
// compares these.
export const comparedIn = ({
  asApproved,
  request,
  own,
  split,
}: Pick<
  Start,
  "asApproved" | "own" | "request" | "split"
>): NonNullable<Launcher> => ({
  ...firstOf(request),
  ...(!asApproved && !own && !split && { compared: true as const }),
});

// The skill of the harness that a start waits for. Once the owner changed the harness, nothing
// waits for the old one: the start goes on, and the comparison of its prompt asks the owner.
export function skillOf(
  launcher: Launcher,
  sourceId = "",
  // Read only when a prompt has a skill.
  harnesses?: () => Harnesses,
) {
  const skill = skillIn(launcher?.prompt);
  if (!skill || !launcher?.compared || !launcher.profile) return skill;
  const now = openingOf(
    launcher.profile,
    launcher.provider,
    sourceId,
    harnesses?.(),
  );
  return now.kind === "skill" && now.text.slice(1) === skill
    ? skill
    : undefined;
}
