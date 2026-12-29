import {
  healthLabel,
  healthOf,
  redOf,
  repairOf,
  type Repair,
} from "../../shared/health.ts";
import { type Health } from "../../shared/schema/health.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";

// Who repairs a branch, in one sentence.
export const repairText = ({ pull, state }: Repair) =>
  state === "open" && pull
    ? `Pull request #${pull.number} repairs it, and waits for its merge.`
    : "An agent repairs it." + (pull ? ` It opened #${pull.number}.` : "");

// Why a repair cannot start now. `asked` is the branch when the form opened, and
// `requestId` the launch of this form, which it can send again.
export function repairProblem(
  asked: Health,
  data: Snapshot,
  requestId?: string,
) {
  const now = healthOf(asked.repository, data);
  if (!now) return `Ducky does not know the state of ${asked.branch} now.`;
  const assignments = data.assignments?.filter(
    (a) => a.requestId !== requestId,
  );
  const repair = repairOf(now, { ...data, assignments });
  if (repair) return repairText(repair);
  if (now.state.kind !== "broken") {
    const red = redOf(now);
    return red
      ? healthLabel(now, red) + "."
      : `${now.branch} is not broken any more.`;
  }
  if (now.commit !== asked.commit)
    return `${now.branch} has a new commit. Close this form, then open it again.`;
}

// Whether the code service can run the checks of this commit again.
export const canRerun = (asked: Health, data: Snapshot) => {
  const now = healthOf(asked.repository, data);
  return (
    now?.commit === asked.commit &&
    now.state.kind === "untested" &&
    !!now.state.rerun
  );
};

// What Ducky knows once the code service accepted to run them.
export const withRerun = (data: Snapshot, commit: string): Snapshot => ({
  ...data,
  health: data.health?.map((h) =>
    h.commit === commit && h.state.kind === "untested"
      ? { ...h, state: { kind: "running", red: true } }
      : h,
  ),
});
