import { codeName } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { progressOf, unpushedText } from "../../shared/progress.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { useFinish } from "../components/Progress.tsx";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { type Popup } from "../lib/popup.ts";
import { Reason } from "../components/ui.tsx";
import { toolProblem, type Entry } from "../lib/work.ts";

// The agent when the form opened, and the panel to return to.
type Props = { agent: Agent; source: Entry };

function ConfirmFinished({ agent: asked, source }: Props) {
  const { close, data, finish } = useDucky();
  const agent = data.agents.find((a) => a.id === asked.id) ?? asked;
  const gone = useGone();
  const marking = useFinish(() => {
    if (!gone.current) finish({ kind: "inspect", entry: source });
  });
  const problem = toolProblem(agent.orchestrator, data);
  const progress = progressOf(agent);
  const note = "note" in progress ? progress.note : undefined;
  return (
    <>
      <Dialog.Title>Mark as finished?</Dialog.Title>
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
      {marking.error && (
        <p role="alert" className="failed">
          {marking.error.message}
        </p>
      )}
      <Reason>{problem}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={marking.isPending || !!problem}
          onClick={() =>
            marking.mutate({
              agentId: asked.id,
              // The version that the owner read.
              updatedAt: asked.updatedAt,
              finished: true,
            })
          }
        >
          Mark as finished
        </button>
      </div>
    </>
  );
}

export const finish: Popup<Props> = {
  origin: ({ source }) => source,
  Content: ConfirmFinished,
};
