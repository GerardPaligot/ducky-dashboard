import { useKept } from "../lib/forms.ts";
import { useState } from "react";
import { botsOf, sameBot } from "../../shared/bots.ts";
import { formatOf } from "../../shared/designs.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { kindFor, kindOf, kindsWith } from "../../shared/schema/kinds.ts";
import { canPost, type ProfileId } from "../../shared/schema/profiles.ts";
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
  | "name"
  | "picture"
  | "kind"
  | "instructions"
  | "comments"
  | "createsIssues"
  | "format"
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
  const { bot, profile, comments, design } = request;
  const { orchestrator, provider, model, reasoning, account } = request;
  const known = bots.find((b) => b.id === bot?.id);
  return {
    id: bot?.id,
    name: known?.name ?? "No bot",
    picture: known?.picture ?? "bot",
    kind: known?.kind ?? kindFor(profile),
    instructions: bot?.instructions ?? "",
    // Work that is no review says nothing about them, so it is no difference.
    comments: canPost(profile) ? !!comments : !!known?.comments,
    // Only the one of a design counts in a plan.
    format:
      design?.kind === "write" && known && design.format !== formatOf(known)
        ? design.format
        : known?.format,
    settings: { orchestrator, provider, model, reasoning, account },
    planned: true,
  };
}

// The bot of one agent, and its setup for this start.
export function useBotChoice({
  name,
  sourceId,
  place,
  tools,
  enabled = true,
  initial,
}: {
  // Its name in the form that keeps it.
  name: string;
  sourceId?: string;
  place: Place;
  tools: OrchestratorId[];
  // Off when the agent keeps its own setup.
  enabled?: boolean;
  initial?: Picked;
}) {
  const { data } = useDucky();
  const [picked, setPicked] = useKept(name, initial);
  const [kept] = useState(initial?.planned && initial);
  const [posting, setPosting] = useKept(name + " posting", !!initial?.comments);
  const [opening] = useState(() => firstOrchestrator(tools));
  const choice = useAgentChoice({
    name: name + " choice",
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
        : sameBot(picked, live)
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

// Its kind, unless its name already says it.
export const detailsOf = ({ name, kind }: Pick<Bot, "name" | "kind">) =>
  name === kindOf(kind).name ? [] : [kindOf(kind).name];

// One bot among others, for a choice without a setup.
export const botCard = (
  { id, name, picture, kind }: Bot,
  checked: boolean,
  pick: () => void,
): Card => ({
  ...{ id, name, picture, checked, pick },
  details: detailsOf({ name, kind }),
});

// The cards of the bots that can do the work, and of the one that is chosen.
export function botCards(
  { picked, name, kept, pick }: BotChoice,
  offered: Bot[],
): Card[] {
  const chosen = picked && keyOf(picked);
  // The bot itself is another choice than the plan only once it differs.
  const others = offered.filter(
    (b) => b.id === chosen || b.id !== kept?.id || !sameBot<Picked>(b, kept),
  );
  const options: Picked[] = [...(kept ? [kept] : []), ...others];
  const missing = picked && !options.some((b) => keyOf(b) === chosen);
  if (missing) options.unshift(picked);
  return options.map((bot) => ({
    id: keyOf(bot),
    picture: bot.picture,
    name: keyOf(bot) === chosen ? (name ?? bot.name) : bot.name,
    details: detailsOf(bot),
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

export const missingBot = (
  uses: readonly ProfileId[] = [],
  place = "this project",
) =>
  uses.length
    ? `This needs ${kindsWith(uses)}, and ${place} has none.`
    : "No bot of this project can do this.";

// Offers to create the bot that the work needs.
export const MissingBot = ({
  uses,
  place,
  create,
}: {
  uses?: readonly ProfileId[];
  place?: string;
  create: () => void;
}) => (
  <p className="missing-bot">
    {missingBot(uses, place)}{" "}
    <button className="secondary" onClick={create}>
      Create a bot
    </button>
  </p>
);
