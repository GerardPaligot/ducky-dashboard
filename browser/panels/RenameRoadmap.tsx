import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { nameOf, sameName, topicOf } from "../../shared/roadmaps.ts";
import { planNameLimit } from "../../shared/schema/roadmaps.ts";
import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { useKept } from "../lib/forms.ts";
import { type Popup } from "../lib/popup.ts";
import { useRoadmapChange } from "../lib/roadmaps.ts";

type Props = { id: string };

function RenameRoadmap({ id }: Props) {
  const { close, data } = useDucky();
  const { act, off } = useRoadmapChange(id, { kind: "renameRoadmap", id });
  const [opened] = useState(() => data.roadmaps?.find((r) => r.id === id));
  const [name, setName] = useKept("name", opened?.name ?? "", { text: true });
  if (!opened) return <Dialog.Title>This plan is gone</Dialog.Title>;
  const next = name.trim();
  const same = data.roadmaps?.find(
    (r) =>
      r.projectId === opened.projectId &&
      (r.state.kind === "running" || r.state.kind === "proposed") &&
      topicOf(r) !== topicOf(opened) &&
      sameName(nameOf(r), next),
  );
  return (
    <>
      <Dialog.Title>Rename the plan</Dialog.Title>
      <FormNote />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          act({ type: "rename", id, name: next });
        }}
      >
        <label>
          Name
          <input
            value={name}
            maxLength={planNameLimit}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <Reason>
          {same ? `Another plan has the name “${nameOf(same)}”.` : off}
        </Reason>
        <div className="flex justify-end gap-2">
          <button type="button" className="secondary" onClick={close}>
            Cancel
          </button>
          <ActButton
            className="primary"
            off={off}
            disabled={!next || next === opened.name || !!same}
          >
            Rename
          </ActButton>
        </div>
      </form>
    </>
  );
}

export const renameRoadmap: Popup<Props> = {
  className: "project-form launch-form",
  form: ({ id }) => "rename:" + id,
  Content: RenameRoadmap,
};
