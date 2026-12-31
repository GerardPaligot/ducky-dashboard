import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { outcomeOf } from "../../shared/follow.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { instructionLimit } from "../../shared/schema/launch.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import {
  type CopyRequest,
  type TeamRef,
  type TeamRequest,
} from "../../shared/schema/team.ts";
import { copyOf, originals, replacedBy, teamAt } from "../../shared/team.ts";
import { BotState, setupKey } from "../components/BotState.tsx";
import { TeamName } from "../components/TeamName.tsx";
import { PickedBots, TeamNotes } from "../components/PickedBots.tsx";
import { useDucky } from "../lib/ducky.ts";
import { factsOf } from "../lib/follow.ts";
import { teamHash } from "../lib/navigation.ts";
import { type Popup } from "../lib/popup.ts";
import { newTeamId, useAsk } from "../lib/team.ts";

type Props = {
  source: Pick<SourceProject, "id" | "name">;
  // The team to fill first.
  to?: TeamRef;
  // The name of the new team that the owner already asked for.
  name?: string;
};

// Makes a team from the bots and the workflow of a project: a new one, or one that is there.
function AsTeam({ source, to: asked, name: given }: Props) {
  const { close, data, finish, report } = useDucky();
  const { ask, busy } = useAsk();
  const [left, setLeft] = useState<string[]>([]);
  // What the owner wrote, by bot.
  const [texts, setTexts] = useState<Record<string, string>>({});
  // Chosen once, so that asking again makes no second bot.
  const [ids] = useState(() => new Map<string, string>());
  const idOf = (id: string) => {
    if (!ids.has(id)) ids.set(id, crypto.randomUUID());
    return ids.get(id)!;
  };
  const bots = originals(source.id, data);
  const { teams = [] } = data;
  const link = linkOf(data, source.id);
  const [newId] = useState(newTeamId);
  const [wanted, setWanted] = useState<TeamRef>(
    () =>
      asked ??
      (given === undefined
        ? (link?.team ?? teams.find((t) => !botsOf(data.bots, t.id).length)?.id)
        : undefined) ??
      newId,
  );
  const [name, setName] = useState(given ?? "");
  // Another device can delete the one that was chosen.
  const team = teams.find((t) => t.id === wanted);
  const to = team?.id ?? newId;
  const teamName = team?.name ?? (name.trim() || "The new team");
  const known = replacedBy(source.id, to, data);
  const request: CopyRequest = {
    ...{ from: source.id, to },
    bots: bots
      .filter((b) => !left.includes(b.id))
      .map(({ id, instructions, name, settings }) => ({
        ...{ from: id, id: known.get(id) ?? idOf(id), name, settings },
        instructions: texts[id] ?? instructions,
      })),
  };
  const replaced = botsOf(data.bots, to);
  const whole: TeamRequest = team
    ? { type: "all", edit: { on: "copy", request } }
    : {
        ...{ type: "create", team: { id: newId, name: name.trim() } },
        copy: request,
      };
  // Only about the name. The bots have their own notes.
  const outcome =
    !team && name.trim()
      ? outcomeOf(
          { type: "create", team: { id: newId, name: name.trim() } },
          data,
          factsOf(data),
        )
      : undefined;
  const wrongName =
    outcome && "problem" in outcome ? outcome.problem : undefined;
  return (
    <>
      <Dialog.Title>Use as a team</Dialog.Title>
      <p>
        {teamName} gets these bots and their workflow. Remove from the
        instructions what fits only this project. {source.name} does not change
        {link?.team === to
          ? "."
          : `, and does not follow ${teamName} before you choose it.`}
      </p>
      {replaced.length > 0 && (
        <p className="waiting">
          {teamName} already has bots. These ones replace them:{" "}
          {new Intl.ListFormat("en").format(replaced.map((b) => b.name))}.
        </p>
      )}
      <fieldset disabled={busy}>
        {teams.length > 0 && (
          <label>
            Team
            <select
              value={to}
              onChange={(e) =>
                setWanted(
                  teams.find((t) => t.id === e.target.value)?.id ?? newId,
                )
              }
            >
              <option value={newId}>A new team</option>
              {teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {!team && (
          <TeamName name={name} onChange={setName} problem={wrongName} />
        )}
        <PickedBots bots={bots} left={left} onLeft={setLeft}>
          {(bot) => (
            <>
              <BotState key={setupKey(bot)} bot={bot} project={bot} />
              {bot.instructions.trim() ? (
                <label>
                  Instructions
                  <textarea
                    value={texts[bot.id] ?? bot.instructions}
                    maxLength={instructionLimit.project}
                    onChange={(e) =>
                      setTexts({ ...texts, [bot.id]: e.target.value })
                    }
                  />
                </label>
              ) : (
                <small>No instructions</small>
              )}
            </>
          )}
        </PickedBots>
        <TeamNotes
          from={teamAt(source.id, data)}
          left={left}
          team={copyOf(request, data)}
          advice="Check each list. Other projects can have other folders."
        />
        {!request.bots.length && <small>Choose at least one bot.</small>}
        <div className="team-buttons">
          <button className="secondary" onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={
              !request.bots.length || (!team && (!name.trim() || !!wrongName))
            }
            onClick={() =>
              ask({
                title: `Replace the bots in all the projects of ${teamName}?`,
                request: whole,
                done() {
                  finish();
                  report(teamName + " saved");
                  if (given !== undefined) location.hash = teamHash(to);
                },
              })
            }
          >
            {replaced.length ? `Replace ${teamName}` : "Use as a team"}
          </button>
        </div>
      </fieldset>
    </>
  );
}

export const asTeam: Popup<Props> = {
  className: "project-form launch-form",
  Content: AsTeam,
};
