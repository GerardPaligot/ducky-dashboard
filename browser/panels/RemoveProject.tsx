import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { holding } from "../lib/client.ts";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { type Popup } from "../lib/popup.ts";
import { useSaved } from "../lib/saved.ts";
import { type SourceProject } from "../../shared/schema/projects.ts";

type Props = { source: Pick<SourceProject, "id" | "name"> };

function RemoveProject({ source: { id, name } }: Props) {
  const { close, finish, notify, report } = useDucky();
  const gone = useGone();
  const saved = useSaved();
  const removing = useMutation({
    mutationKey: holding("remove-project"),
    mutationFn: () => send("/api/projects/remove", { sourceId: id }),
    async onSuccess() {
      await saved();
      if (!gone.current) finish();
      report("Removed " + name);
    },
    onError(error) {
      if (gone.current) notify(error.message, true);
    },
  });
  const busy = removing.isPending;
  return (
    <>
      <Dialog.Title>Remove {name} from Ducky?</Dialog.Title>
      <p>{id}</p>
      <p>
        Its running agents continue, but Ducky does not show them any more. Its
        planned agents and workflows do not start any more.
      </p>
      <p>The folder, Paseo, Orca and GitHub do not change.</p>
      <p>
        Add the folder again to get its links, bots, workflow and history back.
      </p>
      {removing.isError && (
        <p role="alert" className="failed">
          {removing.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <button className="secondary" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={() => removing.mutate()}
        >
          {busy ? "Removing…" : "Confirm removal"}
        </button>
      </div>
    </>
  );
}

export const removeProject: Popup<Props> = { Content: RemoveProject };
