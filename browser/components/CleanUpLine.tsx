import { Trash2 } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { plural, safeWorktrees, sizeText } from "../lib/worktrees.ts";

// Says how many worktrees nobody needs any more, once Ducky knows.
export function CleanUpLine() {
  const { show, worktrees } = useDucky();
  const { check } = worktrees;
  const safe = safeWorktrees(check?.list);
  if (!check || !safe.length) return null;
  const known = safe.flatMap(({ id }) => check.sizes.sizes[id] ?? []);
  const size = sizeText(known.reduce((sum, size) => sum + size, 0));
  return (
    <div className="clean-up">
      <span>
        {plural(safe.length, "worktree")} to remove
        {known.length > 0 &&
          " · " + (known.length < safe.length ? "at least " : "") + size}
      </span>
      <button
        className="secondary"
        disabled={worktrees.removing}
        onClick={() => show({ kind: "cleanUp", worktrees: safe })}
      >
        <Trash2 />
        Clean up
      </button>
    </div>
  );
}
