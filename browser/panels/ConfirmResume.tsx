import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { onRun } from "../lib/clicking.ts";
import { Dialog } from "@base-ui/react/dialog";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { stepNames } from "../../shared/workflows-words.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { type Entry } from "../../shared/state/work.ts";
import { resumeNotes, resumeOf } from "../../shared/state/follow-notes.ts";
import { useWorkflowChange } from "../lib/workflows.ts";

// The workflow when the form opened, and the panel to return to.
type Props = { run: ShownRun; source?: Entry };

function ConfirmResume({ run, source }: Props) {
  const { close, data, finish } = useDucky();
  const { act, off } = useWorkflowChange({
    on: onRun(run),
    again: { kind: "resume", run, source },
    done: () => finish(source && { kind: "inspect", entry: source }),
  });
  const { title, unsure = [] } = run;
  const { back, checks, restored } = resumeNotes(run, data);
  return (
    <>
      <Dialog.Title>Resume this workflow?</Dialog.Title>
      <FormNote />
      <p className="wrap-anywhere">{title}</p>
      <p className="waiting">{restored}</p>
      <ul className="list-disc pl-5" aria-label="May run twice">
        {unsure.map((step) => (
          <li key={step}>{stepNames[step]}</li>
        ))}
      </ul>
      {[...checks, back].map((note) => (
        <p key={note}>{note}</p>
      ))}
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={off}
          onClick={() => act(resumeOf(run))}
        >
          Resume
        </ActButton>
      </div>
    </>
  );
}

export const resume: Popup<Props> = {
  origin: ({ source }) => source,
  form: ({ run }) => "resume:" + run.id,
  renew: ({ run, ...props }, { workflows }) => ({
    ...props,
    run: workflows?.runs.find((r) => r.id === run.id) ?? run,
  }),
  Content: ConfirmResume,
};
