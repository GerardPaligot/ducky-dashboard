import { type DatabaseSync } from "node:sqlite";
import { withoutLeft } from "../../shared/roadmaps.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type Step } from "../../shared/schema/roadmaps.ts";

export const formatOf = (db: DatabaseSync) =>
  Number(db.prepare("PRAGMA user_version").get()!.user_version);

// Older releases cannot read what is about to be written, so a rollback must offer the
// copy that they left.
export function raiseFormat(db: DatabaseSync, format: number) {
  if (formatOf(db) < format) db.exec(`PRAGMA user_version = ${format}`);
}

// Until this format, a bot had a job instead of a kind, and these uses did not exist.
export const withKinds = {
  format: 14,
  uses: [
    "code-simplifier",
    "docs-writer",
    "docs-reviewer",
    "docs-updater",
  ] satisfies ProfileId[] as ProfileId[],
};

// Until this format, no agent learned from the reviews, and no workflow wrote rules.
export const lessons = 16;

// Until this format, nobody answered an agent that was blocked.
export const blocks = 17;

// A bot with one of these uses raised the format already. An agent can get one without a
// bot too.
export function raiseForUse(db: DatabaseSync, use: ProfileId) {
  if (withKinds.uses.includes(use)) raiseFormat(db, withKinds.format);
  if (use === "lesson-finder") raiseFormat(db, lessons);
  if (use === "block-checker" || use === "block-fixer") raiseFormat(db, blocks);
}

// Whether an older release can read an approved launch and what follows it.
export const isKnownBefore = ({ profile, workflow }: ApprovedLaunch) =>
  ![profile, ...(workflow?.review ?? []).map((r) => r.profile)].some((use) =>
    withKinds.uses.includes(use),
  );

// For the bots of a workflow, or the steps of a task. Until format 9, it had three
// reviewers at most, and until format 11 no final check.
export function raiseForSteps(
  db: DatabaseSync,
  { review = [], final }: { review?: unknown[]; final?: unknown } = {},
) {
  if (review.length > 3) raiseFormat(db, 9);
  if (final) raiseFormat(db, 11);
}

// Until this format, every workflow had a task, and no activity was about a default branch.
export const repairs = 13;

// Until this format, no activity was about a subscription.
export const quotaNews = 15;

// Until this format, a step could wait for ten others at most.
export const longWaits = { format: 12, before: 10 };

// How many others each step can wait for at most, once the owner left out any of the steps
// that are not done. It can say too many, but never too few.
export function mostWaits(steps: Step[]): Map<string, number> {
  const now = new Map(withoutLeft(steps).map((s) => [s.key, s]));
  const found = new Map<string, { most: number; before: Set<string> }>();
  function visit(key: string) {
    const known = found.get(key);
    if (known) return known;
    let most = 0;
    const before = new Set<string>();
    for (const { step } of now.get(key)?.after ?? []) {
      before.add(step);
      // Without this step, the one after it gets all its waits.
      const its =
        now.get(step)?.state.kind === "done" ? undefined : visit(step);
      most += Math.max(1, its?.most ?? 0);
      its?.before.forEach((b) => before.add(b));
    }
    const value = { most: Math.min(most, before.size), before };
    found.set(key, value);
    return value;
  }
  return new Map([...now.keys()].map((key) => [key, visit(key).most]));
}

// An older release also reads the waits without the steps that are left out, and lets the
// owner leave out more of them.
export const canWaitLong = (steps: Step[]) =>
  [...steps.map((s) => s.after.length), ...mostWaits(steps).values()].some(
    (count) => count > longWaits.before,
  );

export function raiseForWaits(db: DatabaseSync, steps: Step[]) {
  if (canWaitLong(steps)) raiseFormat(db, longWaits.format);
}
