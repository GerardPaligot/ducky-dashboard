import { agentProblem } from "../../shared/state/computers.ts";
import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton } from "../components/ui.tsx";
import { codeName } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { progressOf, unpushedText } from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { useFinish } from "../components/Progress.tsx";
import { useDucky } from "../lib/ducky.ts";
import { withAgent, type Popup } from "../lib/popup.ts";
import { Reason } from "../components/ui.tsx";
import { type Entry } from "../../shared/state/work.ts";

// The agent when the form opened, and the panel to return to.
type Props = { agent: Agent; source: Entry };

function ConfirmFinished({ agent: asked, source }: Props) {
  const { close, data, finish } = useDucky();
  const agent = data.agents.find((a) => a.id === asked.id) ?? asked;
  const marking = useFinish(asked, { kind: "finish", agent: asked, source });
  const problem = agentProblem(agent, data);
  const progress = progressOf(agent);
  const note = "note" in progress ? progress.note : undefined;
  return (
    <>
      <Dialog.Title>Mark as finished?</Dialog.Title>
      <FormNote />
      <p className="wrap-anywhere">{agent.title}</p>
      {agent.unpushed && (
        <p className="waiting wrap-anywhere">
          Not {agent.unpushed.alone ? "merged" : `on ${codeName()}`}:{" "}
          {unpushedText(agent.unpushed)}.
        </p>
      )}
      {note && <p className="waiting">{note}</p>}
      <p>
        Its files stay where they are. Ducky stops reminding you until the agent
        works again.
      </p>
      <Reason>{problem ?? marking.off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={marking.off}
          disabled={!!problem}
          onClick={() => {
            if (marking.finish(true))
              finish({ kind: "inspect", entry: source });
          }}
        >
          Mark as finished
        </ActButton>
      </div>
    </>
  );
}

export const finish: Popup<Props> = {
  origin: ({ source }) => source,
  form: ({ agent }) => "finish:" + agent.id,
  renew: withAgent,
  Content: ConfirmFinished,
};
