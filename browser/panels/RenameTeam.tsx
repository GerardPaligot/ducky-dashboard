import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { outcomeOf } from "../../shared/follow.ts";
import { type NamedTeam, type TeamRequest } from "../../shared/schema/team.ts";
import { TeamName } from "../components/TeamName.tsx";
import { useDucky } from "../lib/ducky.ts";
import { factsOf } from "../../shared/state/follow.ts";
import { type Popup } from "../lib/popup.ts";
import { useAsk } from "../lib/team.ts";

type Props = { team: NamedTeam };

function RenameTeam({ team }: Props) {
  const { close, data, finish, report } = useDucky();
  const { ask, busy } = useAsk();
  const [name, setName] = useState(team.name);
  const next = name.trim();
  const request: TeamRequest = { type: "rename", team: team.id, name: next };
  const outcome = outcomeOf(request, data, factsOf(data));
  const problem = next && "problem" in outcome ? outcome.problem : undefined;
  return (
    <>
      <Dialog.Title>Rename {team.name}</Dialog.Title>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask({
            ...{ title: `Rename ${team.name}`, request },
            done() {
              finish();
              report(`The team is now called ${next}`);
            },
          });
        }}
      >
        <fieldset disabled={busy}>
          <TeamName name={name} onChange={setName} problem={problem} />
          <div className="team-buttons">
            <button type="button" className="secondary" onClick={close}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={!next || next === team.name || !!problem}
            >
              Rename
            </button>
          </div>
        </fieldset>
      </form>
    </>
  );
}

export const renameTeam: Popup<Props> = {
  className: "project-form launch-form",
  Content: RenameTeam,
};
