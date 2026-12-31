import { Dialog } from "@base-ui/react/dialog";
import { useState } from "react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { hasCode } from "../../shared/tasks.ts";
import { FormNote } from "../components/ClickNotes.tsx";
import { ComputerField } from "../components/WhichComputer.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { useClick, useOff } from "../lib/clicking.ts";
import { onClone, placesOf, whereName } from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { useForm, useKept } from "../lib/forms.ts";
import { type Popup } from "../lib/popup.ts";

type Props = { project: DuckyProject };

// Gives a project its folder on another computer: a new clone, or one that is there.
function CloneProject({ project }: Props) {
  const { close, data, finish } = useDucky();
  const act = useClick();
  const form = useForm();
  const { id, name, repository, sourceId } = project;
  const known = placesOf(data, sourceId);
  const [places] = useState(() =>
    (data.computers ?? []).map((c) => c.id).filter((c) => !known.includes(c)),
  );
  const [computer, choose] = useKept("computer", () => places[0]);
  // Without a code service there is nothing to clone from.
  const canClone = hasCode(project);
  const [has, setHas] = useKept("has", () => !canClone);
  const [text, setText] = useKept("folder", () => "");
  const folder = text.trim();
  const on = onClone(sourceId);
  const off = useOff(on);
  const where = whereName(data, computer);
  return (
    <>
      <Dialog.Title>Bring {name} to another computer</Dialog.Title>
      <FormNote />
      <ComputerField
        places={places}
        value={computer}
        choose={(next) => next && choose(next)}
      />
      {canClone ? (
        <fieldset>
          <label>
            <input
              type="radio"
              name="clone"
              checked={!has}
              onChange={() => setHas(false)}
            />
            <span>
              Clone {repository}
              <small>Into the folder “ducky” of your home folder there</small>
            </span>
          </label>
          <label>
            <input
              type="radio"
              name="clone"
              checked={has}
              onChange={() => setHas(true)}
            />
            Use a clone that is there
          </label>
        </fieldset>
      ) : (
        <p>
          Ducky cannot clone this project, because it has no service for its
          code. Choose its folder there.
        </p>
      )}
      {has && (
        <input
          aria-label={`Path on ${where}`}
          value={text}
          placeholder="~/projects/app"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          onChange={(e) => setText(e.target.value)}
        />
      )}
      <p className="muted">
        Its work continues where it is. After this, choose the computer of its
        next work with “Runs on”.
      </p>
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={off}
          disabled={!computer || (has && !/^[/~]/.test(folder))}
          onClick={() => {
            const accepted = act({
              ...{ kind: "clone", title: name, on, form },
              request: { projectId: id, computer, ...(has && { folder }) },
              again: { kind: "cloneProject", project },
              said: () => `${name} is now also on ${where}`,
            });
            if (accepted) finish();
          }}
        >
          {has ? "Use this folder" : "Clone"}
        </ActButton>
      </div>
    </>
  );
}

export const cloneProject: Popup<Props> = {
  className: "project-form clone-form",
  form: ({ project }) => "clone:" + project.sourceId,
  Content: CloneProject,
};
