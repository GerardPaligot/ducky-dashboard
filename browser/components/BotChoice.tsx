import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type LaunchRequest } from "../../shared/schema/launch.ts";
import { profileOf, type ProfileId } from "../../shared/schema/profiles.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import { useDucky } from "../lib/ducky.ts";
import { standard, type Setup } from "../lib/setup.ts";
import { AgentFields, SetupLine, useAgentChoice } from "./AgentFields.tsx";
import { type Place } from "./Accounts.tsx";
import { BotTag } from "./BotTag.tsx";
import {
  CommenterNote,
  CommentsOption,
  type useCommenter,
} from "./Commenter.tsx";
import { firstOrchestrator } from "./OrchestratorSelect.tsx";

// A copy of the bot that the form uses, or what a plan kept of it. A refresh never
// changes it.
type Picked = Pick<
  Bot,
  "name" | "picture" | "job" | "instructions" | "comments"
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
  const bots = botsOf(data.bots, sourceId);
  const live = picked && bots.find((b) => b.id === picked.id);
  const same = (a: Picked, b: Picked) =>
    (["job", "instructions", "comments"] as const).every(
      (key) => a[key] === b[key],
    ) &&
    (
      ["orchestrator", "account", "provider", "model", "reasoning"] as const
    ).every((key) => a.settings[key] === b.settings[key]);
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
    bots,
    picked,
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
    blocked: !!stale || (enabled && (!picked || choice.blocked)),
  };
}

export type BotChoice = ReturnType<typeof useBotChoice>;

export function BotSelect({
  choice: { picked, kept, live, pick, stale },
  offered,
  label = "Bot",
  none = "Choose a bot",
}: {
  choice: BotChoice;
  // The bots that can do the work.
  offered: Bot[];
  label?: string;
  // What to show while no bot is chosen.
  none?: string;
}) {
  const options: Picked[] = [...(kept ? [kept] : []), ...offered];
  const missing =
    picked && !options.some((b) => keyOf(b) === keyOf(picked)) && picked;
  return (
    <>
      <label>
        {label}
        <select
          value={picked ? keyOf(picked) : ""}
          onChange={(e) =>
            pick(options.find((b) => keyOf(b) === e.target.value))
          }
        >
          <option value="">{none}</option>
          {missing && (
            <option value={keyOf(missing)} disabled>
              {missing.name}
            </option>
          )}
          {options.map((b) => (
            <option key={keyOf(b)} value={keyOf(b)}>
              {b.name} · {profileOf(b.job).job}
              {b.planned && " · As planned"}
            </option>
          ))}
        </select>
      </label>
      {stale === "gone" ? (
        <p role="alert">This bot was deleted. Choose another one.</p>
      ) : stale === "changed" ? (
        <p role="alert">
          This bot changed.{" "}
          <button className="inline-action" onClick={() => pick(live)}>
            Use it as it is now
          </button>
        </p>
      ) : (
        missing && (
          <small role="alert">
            This bot cannot do this work. Choose another one.
          </small>
        )
      )}
    </>
  );
}

// The bot, its job and its setup in one line, and what can change for this start.
export function BotSetup({
  choice: { picked, live, choice, posting, setPosting },
  setup = true,
  commenting,
}: {
  choice: BotChoice;
  // Off for an agent that keeps its own.
  setup?: boolean;
  // Only where the bot can post comments.
  commenting?: ReturnType<typeof useCommenter>;
}) {
  const [opened, setOpened] = useState(false);
  if (!picked) return null;
  const reviews = picked.job === "reviewer" && !!commenting;
  // What waits for a choice is never hidden.
  const problem =
    (setup && !!choice.problem) ||
    (reviews && posting && commenting.poster.isError);
  return (
    <div className="bot-setup">
      <p className="wrap-anywhere">
        <BotTag bot={live ?? picked} />{" "}
        <span className="muted">
          · {profileOf(picked.job).job}
          {setup && (
            <>
              {" · "}
              <SetupLine choice={choice} />
            </>
          )}
        </span>
      </p>
      {reviews && posting && <CommenterNote {...commenting} />}
      {(setup || reviews) && (
        <details
          open={opened || problem}
          onToggle={(e) => setOpened(e.currentTarget.open)}
        >
          <summary>Change for this time</summary>
          {setup && <AgentFields choice={choice} provider={false} />}
          {reviews && (
            <CommentsOption checked={posting} onChange={setPosting} />
          )}
          <small role="status">
            {(setup && choice.changed) ||
            (reviews && posting !== picked.comments)
              ? "Changed for this launch only."
              : "The bot does not change."}
          </small>
        </details>
      )}
    </div>
  );
}

// Offers to create the bot that the work needs.
export const MissingBot = ({
  job,
  second,
  create,
}: {
  job?: ProfileId;
  // The project has one, but the work needs two.
  second?: boolean;
  create: () => void;
}) => (
  <p className="missing-bot">
    {job
      ? `No ${second ? "other " : ""}bot of this project has the job “${profileOf(job).job}”.`
      : "No bot of this project can do this."}{" "}
    <button className="secondary" onClick={create}>
      Create a bot
    </button>
  </p>
);
