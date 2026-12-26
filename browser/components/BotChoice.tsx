import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { profileOf, type ProfileId } from "../../shared/schema/profiles.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { useDucky } from "../lib/ducky.ts";
import { standard, type Setup } from "../lib/setup.ts";
import { useAgentChoice } from "./AgentFields.tsx";
import { type Place } from "./Accounts.tsx";
import { type Card } from "./Cards.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";

// A copy of the bot that the form uses, or what a plan kept of it. A refresh never
// changes it.
type Picked = Pick<
  Bot,
  "name" | "picture" | "job" | "instructions" | "comments" | "createsIssues"
> & {
  // Absent for a plan that was made before bots.
  id?: string;
  settings: Setup;
  planned?: true;
};

const plannedKey = "plan";

const keyOf = (bot: Picked) => (bot.planned ? plannedKey : bot.id!);

// What a plan keeps, also when its bot changed or was deleted since.
export function plannedBot(request: LaunchRequest, bots: Bot[] = []): Picked {
  const { bot, profile, comments } = request;
  const { orchestrator, provider, model, reasoning, account } = request;
  const known = bots.find((b) => b.id === bot?.id);
  return {
    id: bot?.id,
    name: known?.name ?? "No bot",
    picture: known?.picture ?? "bot",
    job: profile,
    instructions: bot?.instructions ?? "",
    comments: !!comments,
    settings: { orchestrator, provider, model, reasoning, account },
    planned: true,
  };
}

const same = (a: Picked, b: Picked) =>
  (["job", "instructions", "comments", "createsIssues"] as const).every(
    (key) => a[key] === b[key],
  ) &&
  (
    ["orchestrator", "account", "provider", "model", "reasoning"] as const
  ).every((key) => a.settings[key] === b.settings[key]);

// The bot of one agent, and its setup for this start.
export function useBotChoice({
  sourceId,
  place,
  tools,
  enabled = true,
  initial,
}: {
  sourceId?: string;
  place: Place;
  tools: OrchestratorId[];
  // Off when the agent keeps its own setup.
  enabled?: boolean;
  initial?: Picked;
}) {
  const { data } = useDucky();
  const [picked, setPicked] = useState(initial);
  const [kept] = useState(initial?.planned && initial);
  const [posting, setPosting] = useState(!!initial?.comments);
  const [opening] = useState(() => firstOrchestrator(tools));
  const choice = useAgentChoice({
    tools,
    place,
    enabled: enabled && !!picked,
    initial: initial?.settings ?? { ...standard, orchestrator: opening },
  });
  const live =
    picked && botsOf(data.bots, sourceId).find((b) => b.id === picked.id);
  const stale: "gone" | "changed" | undefined =
    !picked || picked.planned
      ? undefined
      : !live
        ? "gone"
        : same(picked, live)
          ? undefined
          : "changed";
  function pick(bot?: Picked) {
    setPicked(bot);
    setPosting(!!bot?.comments);
    if (bot) choice.fill(bot.settings);
  }
  return {
    picked,
    // A plan can be older than bots.
    name: picked?.id && (live ?? picked).name,
    kept,
    live,
    pick,
    choice,
    posting,
    setPosting,
    stale,
    // What the launch request holds of it.
    bot: picked?.id
      ? { id: picked.id, instructions: picked.instructions }
      : undefined,
  };
}

export type BotChoice = ReturnType<typeof useBotChoice>;

// The cards of the bots that can do the work, and of the one that is chosen.
export function botCards(
  { picked, name, kept, pick }: BotChoice,
  offered: Bot[],
): Card[] {
  const chosen = picked && keyOf(picked);
  // The bot itself is another choice than the plan only once it differs.
  const others = offered.filter(
    (b) => b.id === chosen || b.id !== kept?.id || !same(b, kept),
  );
  const options: Picked[] = [...(kept ? [kept] : []), ...others];
  const missing = picked && !options.some((b) => keyOf(b) === chosen);
  if (missing) options.unshift(picked);
  return options.map((bot) => ({
    id: keyOf(bot),
    picture: bot.picture,
    name: keyOf(bot) === chosen ? (name ?? bot.name) : bot.name,
    details: [profileOf(bot.job).job],
    badge: bot.planned && "As planned",
    checked: keyOf(bot) === chosen,
    disabled: missing && keyOf(bot) === chosen,
    pick: () => pick(bot),
  }));
}

// What is wrong with the bot that is chosen.
export function BotAlert({
  choice: { picked, live, pick, stale },
  offered,
}: {
  choice: BotChoice;
  offered: Bot[];
}) {
  if (!picked || picked.planned) return null;
  if (stale === "gone")
    return <p role="alert">This bot was deleted. Choose another one.</p>;
  if (stale === "changed")
    return (
      <p role="alert">
        This bot changed.{" "}
        <button className="inline-action" onClick={() => pick(live)}>
          Use it as it is now
        </button>
      </p>
    );
  if (!offered.some((b) => b.id === picked.id))
    return (
      <small role="alert">
        This bot cannot do this work. Choose another one.
      </small>
    );
  return null;
}

export const missingBot = (job?: ProfileId) =>
  job
    ? `No bot of this project has the job “${profileOf(job).job}”.`
    : "No bot of this project can do this.";

// Offers to create the bot that the work needs.
export const MissingBot = ({
  job,
  create,
}: {
  job?: ProfileId;
  create: () => void;
}) => (
  <p className="missing-bot">
    {missingBot(job)}{" "}
    <button className="secondary" onClick={create}>
      Create a bot
    </button>
  </p>
);
