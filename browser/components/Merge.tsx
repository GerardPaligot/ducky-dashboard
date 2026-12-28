import { GitMerge } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { healthLabel, healthOf, redOf, repairOf } from "../../shared/health.ts";
import { repositoryOf } from "../../shared/links.ts";
import { below } from "../../shared/stacks.ts";
import { label, prEntry, type Entry } from "../lib/work.ts";
import { mergeRefusal } from "../../shared/merge.ts";
import { type PR } from "../../shared/schema/pulls.ts";

// `source` is the panel that shows it, to return there.
type Props = {
  pr: PR;
  source?: Entry;
  // It is what the owner is recommended to do.
  main?: boolean;
};

// Offers to merge a pull request that is ready.
export function MergeButton({ pr, source, main }: Props) {
  const { data, pulls, show } = useDucky();
  if (mergeRefusal(pr, below(pr, pulls))) return null;
  return (
    <button
      className={(main ? "primary" : "secondary") + " merge"}
      aria-label={"Merge " + label(prEntry(pr), data)}
      onClick={() => show({ kind: "merge", pr, source })}
    >
      <GitMerge />
      Merge
    </button>
  );
}

// Says that the branch it goes into is broken or was not tested. The merge can be the
// repair, so it stays possible.
export function IntoRed({
  pr,
  into = pr.baseRefName,
}: Props & { into?: string }) {
  const { data } = useDucky();
  const health = healthOf(repositoryOf(pr.url), data);
  const red = health && redOf(health);
  if (!health || !red || health.branch !== into) return null;
  const repairs = repairOf(health, data)?.pull?.url === pr.url;
  return (
    <p className="waiting">
      {healthLabel(health, red)}
      {repairs
        ? ", and this pull request repairs it."
        : `. You can still merge${red.kind === "broken" ? ", for example if this repairs it" : ""}.`}
    </p>
  );
}

// The button, or why the owner's pull request is not ready.
export function MergeState({ pr, source, main }: Props) {
  const { pulls } = useDucky();
  const reason = mergeRefusal(pr, below(pr, pulls));
  if (!reason)
    return (
      <div className="mb-4">
        <IntoRed pr={pr} />
        <MergeButton pr={pr} source={source} main={main} />
      </div>
    );
  return (
    pr.mine && (
      <>
        <p>Not ready to merge · {reason}</p>
        <IntoRed pr={pr} />
      </>
    )
  );
}
