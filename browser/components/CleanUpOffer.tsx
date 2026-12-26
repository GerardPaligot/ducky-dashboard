import { X } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { worktreeHash } from "../lib/navigation.ts";
import { plural } from "../lib/worktrees.ts";

// Offers to remove what a merge leaves on the Mac.
export function CleanUpOffer() {
  const { worktrees } = useDucky();
  const { offer } = worktrees;
  if (!offer) return null;
  const { url, name, ready } = offer;
  return (
    <div className="offer" role="status">
      <div>
        <b>{name} is merged</b>
        <small>{plural(ready.length, "worktree")} to remove</small>
      </div>
      <button
        className="secondary"
        onClick={() => {
          worktrees.preload();
          worktrees.drop(url);
          // In the history, so Back returns to the page of the merge.
          location.hash = worktreeHash({ pull: url });
          document.querySelector("main")?.scrollTo(0, 0);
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
