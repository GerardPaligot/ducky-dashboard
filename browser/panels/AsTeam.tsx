import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { linkOf } from "../../shared/follow.ts";
import { instructionLimit } from "../../shared/schema/launch.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";
import { teamId, type CopyRequest } from "../../shared/schema/team.ts";
import {
  copyOf,
  originals,
  replacedBy,
  teamAt,
  teamName,
} from "../../shared/team.ts";
import { BotState, setupKey } from "../components/BotState.tsx";
import { PickedBots, TeamNotes } from "../components/PickedBots.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useAsk } from "../lib/team.ts";

type Props = { source: Pick<SourceProject, "id" | "name"> };

// Makes My team from the bots and the workflow of a project.
function AsTeam({ source }: Props) {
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
  const known = replacedBy(source.id, data);
  const request: CopyRequest = {
    from: source.id,
    bots: bots
      .filter((b) => !left.includes(b.id))
      .map(({ id, instructions, name, settings }) => ({
        ...{ from: id, id: known.get(id) ?? idOf(id), name, settings },
        instructions: texts[id] ?? instructions,
      })),
  };
  const replaced = botsOf(data.bots, teamId);
  const name = replaced.length ? "Replace my team" : "Use as my team";
  return (
    <>
      <Dialog.Title>Use as my team</Dialog.Title>
      <p>
        {teamName} gets these bots and their workflow. Remove from the
        instructions what fits only this project. {source.name} does not change
        {linkOf(data, source.id)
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
            disabled={!request.bots.length}
            onClick={() =>
              ask({
                title: `Replace ${teamName} in all projects?`,
                request: { type: "all", edit: { on: "copy", request } },
                done() {
                  finish();
                  report(teamName + " saved");
                },
              })
            }
          >
            {name}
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
