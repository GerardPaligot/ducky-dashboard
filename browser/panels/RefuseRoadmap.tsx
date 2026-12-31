import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { useKept } from "../lib/forms.ts";
import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { instructionLimit } from "../../shared/schema/launch.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useRoadmapChange } from "../lib/roadmaps.ts";
import { leadName, revisedBy } from "../../shared/state/steps.ts";

type Props = { id: string };

function RefuseRoadmap({ id }: Props) {
  const { close, data } = useDucky();
  const { act, off } = useRoadmapChange(id, { kind: "refuseRoadmap", id });
  const [opened] = useState(() => data.roadmaps?.find((r) => r.id === id));
  const [reason, setReason] = useKept("reason", "", { text: true });
  if (!opened) return <Dialog.Title>This plan is gone</Dialog.Title>;
  const { projectId, version } = opened;
  return (
    <>
      <Dialog.Title>Refuse this plan?</Dialog.Title>
      <FormNote />
      <p>
        {revisedBy(opened, data)
          ? "Nothing of this version starts. The plan that you approved goes on as it is."
          : "Nothing of it starts."}
      </p>
      <label>
        Reason (optional)
        <textarea
          value={reason}
          maxLength={instructionLimit.project}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <p className="muted">
        {leadName(projectId, data)} reads it the next time that it looks at the
        project. To get another plan, ask in its conversation.
      </p>
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={off}
          onClick={() =>
            act({
              type: "refuse",
              ...{ id, version },
              reason: reason.trim() || undefined,
            })
          }
        >
          Refuse plan
        </ActButton>
      </div>
    </>
  );
}

export const refuseRoadmap: Popup<Props> = {
  form: ({ id }) => "refuse:" + id,
  Content: RefuseRoadmap,
};
