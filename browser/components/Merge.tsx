import { GitMerge } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { healthLabel, healthOf, redOf, repairOf } from "../../shared/health.ts";
import { repositoryOf } from "../../shared/links.ts";
import { below } from "../../shared/stacks.ts";
import { clickOn } from "../../shared/state/clicked.ts";
import { useClicks, useOff } from "../lib/clicking.ts";
import { key, label, prEntry, type Entry } from "../../shared/state/work.ts";
import { mergeRefusal } from "../../shared/merge.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { ActButton } from "./ui.tsx";

// `source` is the panel that shows it, to return there.
type Props = {
  pr: PR;
  source?: Entry;
  // It is what the owner is recommended to do.
  main?: boolean;
};

// Offers to merge a pull request that is ready.
export function MergeButton({ pr, source, main }: Props) {
  const { data, pulls, show, shown } = useDucky();
  const on = [key(prEntry(pr))];
  const list = useClicks();
  const id = clickOn(on, shown)?.id;
  const merging = list.some((c) => c.id === id && c.kind === "merge");
  const off = useOff(on);
  // It stays during the click, so that the focus is not lost.
  if (!merging && mergeRefusal(pr, below(pr, pulls))) return null;
  return (
    <ActButton
      off={off}
      title={off}
      className={(main ? "primary" : "secondary") + " merge"}
      aria-label={"Merge " + label(prEntry(pr), data)}
      onClick={() => show({ kind: "merge", pr, source })}
    >
      <GitMerge />
      {merging ? clickOn(on, shown)!.label : "Merge"}
    </ActButton>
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

// Why the owner's pull request is not ready, or what to know before its merge.
export function MergeNote({ pr }: Pick<Props, "pr">) {
  const { pulls } = useDucky();
  const reason = mergeRefusal(pr, below(pr, pulls));
  return reason && !pr.mine ? null : (
    <>
      {reason && <p>Not ready to merge · {reason}</p>}
      <IntoRed pr={pr} />
    </>
  );
}

// The button, or why there is none.
export const MergeState = ({ pr, source }: Omit<Props, "main">) => (
  <>
    <MergeNote pr={pr} />
    <div className="mb-4 empty:hidden">
      <MergeButton pr={pr} source={source} />
    </div>
  </>
);
