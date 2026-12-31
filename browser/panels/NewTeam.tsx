import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { outcomeOf } from "../../shared/follow.ts";
import { type TeamRequest } from "../../shared/schema/team.ts";
import { teamsWithBots } from "../../shared/team.ts";
import { TeamName } from "../components/TeamName.tsx";
import { useDucky } from "../lib/ducky.ts";
import { factsOf } from "../lib/follow.ts";
import { teamHash } from "../lib/navigation.ts";
import { type Popup } from "../lib/popup.ts";
import { newTeamId, useAsk } from "../lib/team.ts";

type From = "nothing" | "team" | "project";

// Makes a team from nothing or from another one. The bots of a project go on in `AsTeam`.
function NewTeam() {
  const { close, data, finish, report, show } = useDucky();
  const { ask, busy } = useAsk();
  // Chosen once, so that asking again makes no second team and no second bot.
  const [id] = useState(newTeamId);
  const [ids] = useState(() => new Map<string, string>());
  const idOf = (bot: string) => {
    if (!ids.has(bot)) ids.set(bot, crypto.randomUUID());
    return ids.get(bot)!;
  };
  const [name, setName] = useState("");
  const [from, setFrom] = useState<From>("nothing");
  const teams = teamsWithBots(data);
  const projects = (data.sources ?? []).filter(
    (s) => botsOf(data.bots, s.id).length,
  );
  const [teamId, setTeamId] = useState(teams.at(0)?.id);
  const [sourceId, setSourceId] = useState(projects.at(0)?.id);
  const source = projects.find((s) => s.id === sourceId) ?? projects.at(0);
  const original = teams.find((t) => t.id === teamId) ?? teams.at(0);
  const request: TeamRequest = {
    ...{ type: "create", team: { id, name: name.trim() } },
    ...(from === "team" &&
      original && {
        copy: {
          ...{ from: original.id, to: id },
          bots: botsOf(data.bots, original.id).map((bot) => ({
            ...{ from: bot.id, id: idOf(bot.id), name: bot.name },
            ...{ instructions: bot.instructions, settings: bot.settings },
          })),
        },
      }),
  };
  const outcome = outcomeOf(request, data, factsOf(data));
  const problem =
    name.trim() && "problem" in outcome ? outcome.problem : undefined;
  function create() {
    if (from === "project" && source)
      return show({ kind: "asTeam", source, name: name.trim() });
    ask({
      ...{ title: "New team", request },
      done() {
        finish();
        report(`${name.trim()} created`);
        location.hash = teamHash(id);
      },
    });
  }
  const options: { value: From; text: string; offered: boolean }[] = [
    { value: "nothing", text: "Nothing", offered: true },
    { value: "team", text: "A copy of a team", offered: teams.length > 0 },
    {
      ...{ value: "project", text: "The bots of a project" },
      offered: projects.length > 0,
    },
  ];
  return (
    <>
      <Dialog.Title>New team</Dialog.Title>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <fieldset disabled={busy}>
          <TeamName name={name} onChange={setName} problem={problem} />
          <fieldset className="follow-choice">
            <legend>Start with</legend>
            {options.map(
              ({ offered, text, value }) =>
                offered && (
                  <label key={value}>
                    <input
                      type="radio"
                      name="from"
                      checked={from === value}
                      onChange={() => setFrom(value)}
                    />
                    {text}
                  </label>
                ),
            )}
          </fieldset>
          {from === "team" && (
            <>
              <label>
                Team to copy
                <select
                  value={original?.id}
                  onChange={(e) =>
                    setTeamId(teams.find((t) => t.id === e.target.value)?.id)
                  }
                >
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <small>
                The new team gets its bots, its workflow and who answers a
                blocked agent. After that, the two teams change separately.
              </small>
            </>
          )}
          {from === "project" && (
            <label>
              Project
              <select
                value={source?.id}
                onChange={(e) => setSourceId(e.target.value)}
              >
                {projects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="team-buttons">
            <button type="button" className="secondary" onClick={close}>
              Cancel
            </button>
            <button className="primary" disabled={!name.trim() || !!problem}>
              {from === "project" ? "Choose the bots" : "Create team"}
            </button>
          </div>
        </fieldset>
      </form>
    </>
  );
}

export const newTeam: Popup<object> = {
  className: "project-form launch-form",
  Content: NewTeam,
};
