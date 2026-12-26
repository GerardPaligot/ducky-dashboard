import { Dialog } from "@base-ui/react/dialog";
import { type Worktree } from "../../shared/schema/worktrees.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { plural, useRemoval, worktreeName } from "../lib/worktrees.ts";

// The list that the owner read, even if a new check changes it. With a project, the
// result is in its tab.
type Props = { worktrees: Worktree[]; projectId?: string };

function ConfirmRemoval({ worktrees: list, projectId }: Props) {
  const { worktrees } = useDucky();
  const { error, remove } = useRemoval({ projectId });
  const missing = list.filter((w) => w.group === "missing");
  const folders = list.filter((w) => w.group !== "missing");
  return (
    <>
      <Dialog.Title>Remove {plural(list.length, "worktree")}?</Dialog.Title>
      {folders.length > 0 && (
        <>
          <Names list={folders} />
          <p>
            Everything in{" "}
            {folders.length === 1 ? "this folder" : "these folders"} is deleted,
            with the files that Git ignores, such as local settings.
          </p>
          {folders.some((w) => w.manager) && (
            <p>Paseo and Orca also close the agents and terminals there.</p>
          )}
        </>
      )}
      {missing.length > 0 && (
        <>
          <h3 className="mt-5 mb-2">Folder missing</h3>
          <Names list={missing} />
          <p>
            Git only forgets{" "}
            {missing.length === 1 ? "this entry" : "these entries"}. If you
            moved a folder, run{" "}
            <code>git worktree repair &lt;new path&gt;</code> in the project
            instead.
          </p>
        </>
      )}
      <p>The branches stay.</p>
      {error && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      <button
        className="primary"
        disabled={worktrees.removing}
        onClick={() => remove(list)}
      >
        Confirm removal
      </button>
    </>
  );
}

function Names({ list }: { list: Worktree[] }) {
  return list.map((w) => (
    <div key={w.id} className="row worktree">
      <div>
        <b>{worktreeName(w)}</b>
        <small>
          {w.project} · {w.id}
        </small>
      </div>
    </div>
  ));
}

export const worktrees: Popup<Props> = { Content: ConfirmRemoval };
