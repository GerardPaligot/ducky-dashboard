// What Needs you says about a red default branch.
import { type Red } from "../../shared/health.ts";
import { type Health } from "../../shared/schema/health.ts";
import { ago } from "./work.ts";

export function branchNeed({ late, readAt }: Health, red: Red) {
  // One of a project that is not open was read some time ago.
  const old =
    !late && Date.now() - Date.parse(readAt) > 3_600_000
      ? ". Read " + ago(readAt)
      : "";
  return red.kind === "broken"
    ? { tone: "failed" as const, reason: "Broken" + old }
    : { tone: "waiting" as const, reason: "Not tested" + old };
}
