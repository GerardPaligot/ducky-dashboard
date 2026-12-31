import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { newNames as namesFor } from "../../shared/bot-names.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { useBotChange } from "../lib/bots.ts";
import { useDucky } from "../lib/ducky.ts";
import { factsOf } from "../../shared/state/follow.ts";
import { type Popup } from "../lib/popup.ts";

const tools = new Intl.ListFormat("en").format(
  Object.values(orchestratorNames),
);

// The project can be a team.
type Props = { project: DuckyProject };

// Shows each new name before the owner confirms.
function NewNames({ project: { sourceId } }: Props) {
  const { close, data, finish, report } = useDucky();
  // What the owner reads is what is sent, also when a bot changes meanwhile.
  const [names] = useState(() =>
    namesFor(sourceId, data, factsOf(data).isHere),
  );
  const change = useBotChange(() => {
    finish();
    report("New names saved");
  });
  return (
    <>
      <Dialog.Title>Use the new names?</Dialog.Title>
      <p>
        The bots keep their history, costs, conversations and pictures. Agents
        that already work keep their title in {tools}.
      </p>
      <ul className="new-names" aria-label="New names">
        {names.map(({ id, from, to }) => (
          <li key={id}>
            {from} → {to}
          </li>
        ))}
      </ul>
      {change.error && (
        <p role="alert" className="failed">
          {change.error.message}
        </p>
      )}
      <div className="team-buttons">
        <button
          className="secondary"
          disabled={change.isPending}
          onClick={close}
        >
          Cancel
        </button>
        <button
          className="primary"
          disabled={change.isPending}
          onClick={() => change.mutate({ type: "rename", sourceId, names })}
        >
          Use the new names
        </button>
      </div>
    </>
  );
}

export const newNames: Popup<Props> = { Content: NewNames };
