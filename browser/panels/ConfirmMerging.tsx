import { Dialog } from "@base-ui/react/dialog";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useWorkflowChange } from "../lib/workflows.ts";

type Props = { project: DuckyProject };

// Asks before Ducky merges in a project without the owner.
function ConfirmMerging({ project: { name, sourceId } }: Props) {
  const { close, finish } = useDucky();
  const { act, busy, error } = useWorkflowChange({ done: () => finish() });
  return (
    <>
      <Dialog.Title>Let Ducky merge in {name}?</Dialog.Title>
      <p>
        When the final check answers <b>Merge</b>, Ducky merges the pull
        request. You get one notification for each merge.
      </p>
      <ul className="merge-risks">
        <li className="waiting">
          Nobody else looks at the work before it is merged.
        </li>
        <li>It does not fit a project where a merge also deploys.</li>
        <li>It does not fit a repository that belongs to a company.</li>
      </ul>
      <p>
        You can go back to <b>You</b> at any time. No merge starts after that.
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
          onClick={() => act({ type: "merging", sourceId, by: "lead" })}
        >
          Let Ducky merge
        </button>
      </div>
    </>
  );
}

export const merging: Popup<Props> = { Content: ConfirmMerging };
