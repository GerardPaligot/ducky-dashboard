import { useLayoutEffect } from "react";
import { reviewersName } from "../../shared/limits.ts";
import { reviewPlaceOf } from "../../shared/local.ts";
import { conditionOf } from "../../shared/rules.ts";
import { nameLimit, type Bot } from "../../shared/schema/bots.ts";
import { instructionLimit } from "../../shared/schema/launch.ts";
import { teamId } from "../../shared/schema/team.ts";
import { type OrchestratorId } from "../../shared/schema/tools.ts";
import {
  changedTeam,
  conditionsOf,
  lostSteps,
  teamAt,
  teamName,
  whatStarts,
} from "../../shared/team.ts";
import { useDucky } from "../lib/ducky.ts";
import { type CopySetup, type TeamCopy, type useCopying } from "../lib/team.ts";
import { type Place } from "./Accounts.tsx";
import { AgentFields, SetupLine, useAgentChoice } from "./AgentFields.tsx";
import { detailsOf } from "./BotChoice.tsx";
import { BotState } from "./BotState.tsx";
import { BotPicture } from "./BotTag.tsx";
import { CommenterNote, type useCommenter } from "./Commenter.tsx";

// Each bot that a form can copy. It stays there while its place is closed, because it
// finds what the owner must change.
export function CopiedBots({
  copy,
  tools,
  place,
  hidden,
}: {
  copy: TeamCopy;
  // The ones that the project of the copies can use, and where its accounts come from.
  tools: OrchestratorId[];
  place: Place;
  hidden?: boolean;
}) {
  return (
    <ul className="copied-bots launch-form" hidden={hidden}>
      {copy.lines.map((line) => {
        const { original: bot, left, name, instructions, setupKey } = line;
        const wrongName = left ? undefined : copy.nameProblemOf(bot);
        return (
          <li key={bot.id} className="panel" aria-label={bot.name}>
            <label className="copied-bot">
              <input
                type="checkbox"
                checked={!left}
                onChange={(e) => copy.leave(bot, !e.target.checked)}
              />
              <BotPicture picture={bot.picture} />
              <b>{bot.name}</b>
              {left && <small>Not copied</small>}
            </label>
            <div hidden={left}>
              {detailsOf(bot).map((kind) => (
                <small key={kind}>{kind}</small>
              ))}
              {copy.to === teamId ? (
                <BotState key={setupKey} bot={bot} project={bot} />
              ) : (
                <Setup
                  key={setupKey}
                  {...{ bot, tools, place }}
                  onSetup={(setup) => copy.setSetup(setupKey, setup)}
                />
              )}
              {bot.comments && <small>Posts its reviews on GitHub</small>}
              {bot.createsIssues && <small>Can create issues</small>}
              {(wrongName || line.renamed) && (
                <label>
                  Name of the copy
                  <input
                    value={name}
                    maxLength={nameLimit}
                    onChange={(e) => copy.edit(bot, { name: e.target.value })}
                  />
                </label>
              )}
              {wrongName && (
                <small role="alert" className="waiting">
                  {wrongName}
                </small>
              )}
              {bot.instructions.trim() ? (
                <label>
                  Instructions
                  <textarea
                    value={instructions}
                    maxLength={instructionLimit.project}
                    onChange={(e) =>
                      copy.edit(bot, { instructions: e.target.value })
                    }
                  />
                </label>
              ) : (
                <small>No instructions</small>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

// How a copy would start its agents in the project that gets it.
function Setup({
  bot,
  tools,
  place,
  onSetup,
}: {
  bot: Bot;
  tools: OrchestratorId[];
  place: Place;
  onSetup: (setup?: CopySetup) => void;
}) {
  const choice = useAgentChoice({ tools, place, initial: bot.settings });
  const { blocked, problem, value } = choice;
  const { account } = choice.accounts;
  const settings =
    account && !blocked ? { ...value, account: account.id } : undefined;
  const setup = settings || problem ? { settings, problem } : undefined;
  // Before the page shows it, so the main button never works with an older setup.
  useLayoutEffect(() => onSetup(setup), [JSON.stringify(setup)]);
  return (
    <>
      <small>
        <SetupLine choice={choice} />
      </small>
      {/* Ducky never guesses an account. */}
      {(problem || choice.changed) && <AgentFields choice={choice} />}
    </>
  );
}

// What the copy does, for what is still chosen.
export function CopyNotes({
  copy: { copy, from, left, places, to, whole },
  commenting,
}: {
  copy: TeamCopy;
  // Who would post the reviews of the copies. Absent for My team, where none does.
  commenting?: ReturnType<typeof useCommenter>;
}) {
  const { places: reviewed } = useDucky().data.workflows ?? {};
  const inDucky = reviewPlaceOf(reviewed, to ?? "").in === "ducky";
  const conditions = conditionsOf(copy);
  return (
    <div className="copy-notes">
      {copy.whole && (
        <>
          <p>{whatStarts(copy.whole.workflow, copy.bots)}</p>
          {to === teamId && (
            <p>
              {reviewersName}: {copy.whole.reviewers}
            </p>
          )}
        </>
      )}
      {commenting && copy.bots.some((b) => b.comments) && (
        <CommenterNote {...commenting} short />
      )}
      {whole &&
        lostSteps(teamAt(from, places), left, inDucky).map((step) => (
          <p key={step} className="waiting">
            {step}
          </p>
        ))}
      {conditions.map(({ bot, rule }) => (
        <p key={bot.id}>
          {bot.name} reviews only when {conditionOf(rule)}.
          {rule.files && (
            <span className="copied-files" aria-label={"List of " + bot.name}>
              {rule.files.map((line) => (
                <code key={line}>{line}</code>
              ))}
            </span>
          )}
        </p>
      ))}
      {conditions.some(({ rule }) => rule.files) && (
        <p>
          {to === teamId
            ? "Check each list. Other projects can have other folders."
            : "Check that each list fits the folders of this repository. You change it later in Workflow."}
        </p>
      )}
    </div>
  );
}

// What stands between the owner and the copy.
export function CopyAlerts({
  copy,
  failure,
  onCheck,
}: {
  copy: TeamCopy;
  failure?: string;
  // The failure on screen is about the state before.
  onCheck: () => void;
}) {
  if (copy.arrived)
    return (
      <p role="status">
        The bots are in {copy.to === teamId ? teamName : "this project"}.
      </p>
    );
  if (copy.changed)
    return (
      <p role="alert" className="waiting">
        {changedTeam}{" "}
        <button
          className="secondary"
          onClick={() => {
            copy.check();
            onCheck();
          }}
        >
          I checked it
        </button>
      </p>
    );
  const reason = copy.problem ?? failure;
  return (
    <>
      {reason && (
        <p role="alert" className="failed">
          {reason}
        </p>
      )}
      {copy.stuck && !copy.problem && (
        <p className="waiting">
          Make the choice that is missing in the list of bots, or leave the bot
          out.
        </p>
      )}
    </>
  );
}

// The whole form of a dialog that copies.
export function CopyForm({
  copy,
  copying: { busy, failure, reset, send },
  name,
  commenting,
  ...list
}: {
  copy: TeamCopy;
  copying: ReturnType<typeof useCopying>;
  // What the main button does.
  name: string;
} & Pick<Parameters<typeof CopiedBots>[0], "tools" | "place"> &
  Pick<Parameters<typeof CopyNotes>[0], "commenting">) {
  const { show } = useDucky();
  const { arrived } = copy;
  return (
    <fieldset disabled={busy}>
      <CopiedBots {...{ copy, ...list }} hidden={arrived} />
      {!arrived && <CopyNotes {...{ copy, commenting }} />}
      <CopyAlerts {...{ copy, failure }} onCheck={reset} />
      {!arrived && !copy.copy.bots.length && (
        <small>
          {copy.lines.length
            ? "Choose at least one bot."
            : "There is no bot to copy any more."}
        </small>
      )}
      <div className="copy-actions">
        {arrived ? (
          <button className="primary" onClick={() => show()}>
            Done
          </button>
        ) : (
          <>
            <button className="secondary" onClick={() => show()}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={!copy.ready}
              onClick={() => send(copy)}
            >
              {busy
                ? "Copying…"
                : failure && !copy.changed
                  ? "Try again"
                  : name}
            </button>
          </>
        )}
      </div>
    </fieldset>
  );
}
