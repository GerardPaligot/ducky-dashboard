import { Dialog } from "@base-ui/react/dialog";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { type Worktree } from "../../shared/schema/worktrees.ts";
import { remote } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { age } from "../lib/work.ts";
import {
  plural,
  reasons,
  sizeText,
  useSizes,
  worktreeName,
} from "../lib/worktrees.ts";

// The list that the owner read, even if a new check changes it. With a project, the
// result is in its tab.
type Props = { worktrees: Worktree[]; projectId?: string };

function CleanUp({ worktrees: list, projectId }: Props) {
  const { data, go, show, worktrees } = useDucky();
  const [cleared, setCleared] = useState<string[]>([]);
  const { data: measured, isPending } = useSizes();
  const selected = list.filter((w) => !cleared.includes(w.id));
  const sizeOf = ({ id }: Worktree) => {
    const size = measured?.sizes[id];
    if (typeof size === "number") return sizeText(size);
    return size === undefined && (isPending || measured?.measuring)
      ? "Measuring…"
      : "Size unknown";
  };
  return (
    <>
      <Dialog.Title>Clean up worktrees</Dialog.Title>
      <p>
        Everything in these folders is deleted, with the files that Git ignores,
        such as local settings. Paseo and Orca close the agents and terminals
        there. The branches stay.
      </p>
      {list.map((w) => (
        <div
          key={w.id}
          className={"row worktree" + (remote ? "" : " pick")}
          title={w.id}
        >
          {!remote && (
            <input
              type="checkbox"
              id={"clean-" + w.id}
              checked={!cleared.includes(w.id)}
              onChange={(e) =>
                setCleared(
                  e.target.checked
                    ? cleared.filter((id) => id !== w.id)
                    : [...cleared, w.id],
                )
              }
            />
          )}
          <div>
            <label htmlFor={"clean-" + w.id}>
              <b>{worktreeName(w)}</b>
            </label>
            <small>
              {w.project} · {reasons[w.reason ?? "inactive"]}
            </small>
            {w.activeAt && (
              <small>Active {age(w.activeAt).replace(/\d+.$/, "$& ago")}</small>
            )}
          </div>
          <code>{sizeOf(w)}</code>
        </div>
      ))}
      {remote ? (
        <p>Remove worktrees on your Mac.</p>
      ) : (
        <div className="selection">
          <button
            className="primary"
            disabled={!selected.length || !data.csrf || worktrees.removing}
            onClick={() => {
              worktrees.remove(selected, projectId);
              if (!projectId) return go("Worktrees");
              show();
              document.querySelector("main")?.scrollTo(0, 0);
            }}
          >
            <Trash2 />
            Remove {plural(selected.length, "worktree")}
          </button>
        </div>
      )}
    </>
  );
}

export const cleanUp: Popup<Props> = { Content: CleanUp };
