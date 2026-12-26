import { GitMerge } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { below } from "../../shared/stacks.ts";
import { label, prEntry, type Entry } from "../lib/work.ts";
import { mergeRefusal } from "../../shared/merge.ts";
import { type PR } from "../../shared/schema/pulls.ts";

// `source` is the panel that shows it, to return there.
type Props = { pr: PR; source?: Entry };

// Offers to merge a pull request that is ready.
export function MergeButton({ pr, source }: Props) {
  const { data, pulls, show } = useDucky();
  if (mergeRefusal(pr, below(pr, pulls))) return null;
  return (
    <button
      className="secondary merge"
      aria-label={"Merge " + label(prEntry(pr), data)}
      onClick={() => show({ kind: "merge", pr, source })}
    >
      <GitMerge />
      Merge
    </button>
  );
}

// The same, or why the owner's pull request is not ready.
export function MergeState({ pr, source }: Props) {
  const { pulls } = useDucky();
  const reason = mergeRefusal(pr, below(pr, pulls));
  if (!reason)
    return (
      <div className="mb-4">
        <MergeButton pr={pr} source={source} />
      </div>
    );
  return pr.mine && <p>Not ready to merge · {reason}</p>;
}
