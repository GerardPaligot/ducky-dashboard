import { X } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { plural } from "../../shared/state/worktrees.ts";

// Offers to remove what a merge leaves on the Mac.
export function CleanUpOffer() {
  const { showWorktrees, worktrees } = useDucky();
  const { offer } = worktrees;
  if (!offer) return null;
  const { url, name, project, ready } = offer;
  return (
    <div className="offer" role="status">
      <div>
        <b>{name} is merged</b>
        <small>{plural(ready.length, "worktree")} to remove</small>
      </div>
      <button
        className="secondary"
        onClick={() => {
          worktrees.preload(project);
          worktrees.drop(url);
          showWorktrees({ projectId: project?.id, pull: url });
        }}
      >
        Remove its worktrees
      </button>
      <button
        aria-label={"Dismiss the worktrees of " + name}
        title="Dismiss"
        onClick={() => worktrees.drop(url)}
      >
        <X />
      </button>
    </div>
  );
}
