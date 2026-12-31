import { FormNote } from "../components/ClickNotes.tsx";
import { ActButton, Reason } from "../components/ui.tsx";
import { onProject, useClick, useOff } from "../lib/clicking.ts";
import { useForm } from "../lib/forms.ts";
import { agentServices, codeName } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { useSaved } from "../lib/saved.ts";
import { linkOf } from "../../shared/follow-sync.ts";
import { teamNameOf } from "../../shared/team.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";

type Props = { source: Pick<SourceProject, "id" | "name"> };

function RemoveProject({ source: { id, name } }: Props) {
  const { close, data, finish } = useDucky();
  const team = linkOf(data, id)?.team;
  const saved = useSaved();
  const act = useClick();
  const form = useForm();
  const on = onProject(id);
  const off = useOff(on);
  // The page shows the projects of a folder, and not its own name.
  const linked = [...(data.projects ?? []), ...(data.unavailable ?? [])].filter(
    (p) => p.sourceId === id,
  );
  return (
    <>
      <Dialog.Title>Remove {name} from Ducky?</Dialog.Title>
      <FormNote />
      <p>{id}</p>
      {linked.length > 0 && (
        <>
          <p>
            {linked.length === 1
              ? "This project leaves Ducky:"
              : `These ${linked.length} projects leave Ducky:`}
          </p>
          <ul className="leaving">
            {linked.map((p) => (
              <li key={p.id}>{p.name}</li>
            ))}
          </ul>
        </>
      )}
      <p>
        Its running agents continue, but Ducky does not show them any more. Its
        planned agents and workflows do not start any more.
      </p>
      <p>
        The folder,{" "}
        {agentServices()
          .map((s) => s.name)
          .join(", ")}{" "}
        and {codeName()} do not change.
      </p>
      <p>
        Add the folder again to get its links, bots, workflow and history back,
        but not its stars.
        {team &&
          ` It does not follow ${teamNameOf(data, team)} any more, until you choose it again.`}
      </p>
      <Reason>{off}</Reason>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={off}
          onClick={() => {
            const accepted = act({
              ...{ kind: "removeProject", title: name, on, form },
              request: { sourceId: id },
              again: { kind: "removeProject", source: { id, name } },
              said() {
                void saved();
                return "Removed " + name;
              },
            });
            if (accepted) finish();
          }}
        >
          Confirm removal
        </ActButton>
      </div>
    </>
  );
}

export const removeProject: Popup<Props> = {
  form: ({ source }) => "remove:" + source.id,
  Content: RemoveProject,
};
