import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { useClick, useOff } from "../lib/clicking.ts";
import { useForm } from "../lib/forms.ts";
import { branchEntry, key } from "../../shared/state/work.ts";
import { codeName } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { type Health } from "../../shared/schema/health.ts";
import { useDucky } from "../lib/ducky.ts";
import { canRerun } from "../lib/health.ts";
import { type Popup } from "../lib/popup.ts";

// The branch when the form opened.
type Props = { health: Health; projectId: string };

function ConfirmRerun({ health, projectId }: Props) {
  const { close, data, finish } = useDucky();
  const { branch, commit, repository } = health;
  const name = codeName(repository);
  const act = useClick();
  const form = useForm();
  const on = [key(branchEntry(health))];
  const off = useOff(on);
  const ready = canRerun(health, data);
  return (
    <>
      <Dialog.Title>Run the checks of {branch} again?</Dialog.Title>
      <FormNote />
      <div className="line">
        <span>Repository</span>
        <span className="min-w-0 text-right">{repository}</span>
      </div>
      <div className="line">
        <span>Commit</span>
        <code>{commit.slice(0, 7)}</code>
      </div>
      <p>
        Ducky then writes to {name}: it asks to run the checks of this commit
        again, with your {name} account. It changes no code.
      </p>
      {!ready && (
        <p role="alert">
          The state of {branch} changed, so there is nothing to run again. Close
          this form.
        </p>
      )}
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={off}
          disabled={!ready}
          onClick={() => {
            const accepted = act({
              ...{ kind: "rerun", title: `${repository} · ${branch}` },
              request: { projectId, commit },
              ...{ on, form, again: { kind: "rerun", health, projectId } },
              said: () => `The checks of ${branch} run again`,
            });
            if (accepted) finish();
          }}
        >
          Run them again
        </ActButton>
      </div>
    </>
  );
}

export const rerun: Popup<Props> = {
  form: ({ health }) => "rerun:" + health.repository,
  renew: ({ health, ...props }, data) => ({
    ...props,
    health:
      data.health?.find((h) => h.repository === health.repository) ?? health,
  }),
  Content: ConfirmRerun,
};
