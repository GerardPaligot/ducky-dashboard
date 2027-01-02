import { Trash2 } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { sizeText } from "../lib/worktrees.ts";
import { plural, readyWorktrees } from "../../shared/state/worktrees.ts";

// Says how many worktrees nobody needs any more, once Ducky knows.
export function CleanUpLine() {
  const { go, worktrees } = useDucky();
  const { check } = worktrees;
  const ready = readyWorktrees(check?.list);
  if (!check || !ready.length) return null;
  const known = ready.flatMap(({ id }) => check.sizes.sizes[id] ?? []);
  const size = sizeText(known.reduce((sum, size) => sum + size, 0));
  return (
    <div className="clean-up">
      <span>
        {plural(ready.length, "worktree")} to remove
        {known.length > 0 &&
          " · " + (known.length < ready.length ? "at least " : "") + size}
      </span>
      <button
        className="secondary"
        onClick={() => {
          worktrees.preload();
          go("Worktrees");
        }}
      >
        <Trash2 />
        Clean up
      </button>
    </div>
  );
}
