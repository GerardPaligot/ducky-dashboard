import { Dialog } from "@base-ui/react/dialog";
import { asksOnly } from "../../shared/asking.ts";
import { answerLimit } from "../../shared/blocked.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useWorkflowChange } from "../lib/workflows.ts";

type Props = { project: DuckyProject };

// Asks before agents get answers in a project without the owner.
function ConfirmAnswering({ project: { name, sourceId } }: Props) {
  const { close, finish } = useDucky();
  const { act, busy, error } = useWorkflowChange({ done: () => finish() });
  return (
    <>
      <Dialog.Title>Let the Chief of Staff answer in {name}?</Dialog.Title>
      <p>
        When an agent stops before its step is done, the Chief of Staff reads
        what it wrote and its work, and answers it. You read the answers later.
      </p>
      <p>{asksOnly}</p>
      <ul className="merge-risks">
        <li className="waiting">
          Nobody else reads an answer before the agent gets it.
        </li>
        <li>
          An answer gives no permission. The agent keeps those of its step.
        </li>
        <li>After {answerLimit} answers at the same step, you decide.</li>
        <li>
          Each look is a message in the conversation of the task, and uses a
          part of your subscription.
        </li>
      </ul>
      <p>
        You can go back to <b>You</b> at any time. No answer is sent after that.
      </p>
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={() => act({ type: "answering", sourceId, by: "lead" })}
        >
          Let it answer
        </button>
      </div>
    </>
  );
}

export const answering: Popup<Props> = { Content: ConfirmAnswering };
