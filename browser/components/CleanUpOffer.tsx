import { X } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { plural } from "../lib/worktrees.ts";

// Offers to remove what a merge leaves on the Mac.
export function CleanUpOffer() {
  const { show, worktrees } = useDucky();
  const { offer } = worktrees;
  if (!offer) return null;
  const { url, name, safe, kept } = offer;
  return (
    <div className="offer" role="status">
      <div>
        <b>{name} is merged</b>
        <small>{plural(safe.length, "worktree")} to remove</small>
      </div>
      <button
        className="secondary"
        disabled={worktrees.removing}
        onClick={() =>
          show({ kind: "cleanUp", worktrees: safe, kept, pull: url })
        }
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
