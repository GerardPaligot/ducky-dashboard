import { type DatabaseSync } from "node:sqlite";
import { withoutLeft } from "../../shared/roadmaps.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { type KindId } from "../../shared/schema/kinds.ts";
import { type ProfileId } from "../../shared/schema/profiles.ts";
import { type Step } from "../../shared/schema/roadmaps.ts";

export const formatOf = (db: DatabaseSync) =>
  Number(db.prepare("PRAGMA user_version").get()!.user_version);

// Older releases cannot read what is about to be written, so a rollback must offer the
// copy that they left.
export function raiseFormat(db: DatabaseSync, format: number) {
  if (formatOf(db) < format) db.exec(`PRAGMA user_version = ${format}`);
}

// Until this format, a bot had a job instead of a kind.
export const withKinds = 14;

// Until this format, no agent learned from the reviews, and no workflow wrote rules.
export const lessons = 16;

// Until this format, nobody answered an agent that was blocked.
const blocks = 17;

// Until this format, no bot looked at the security.
const security = 18;

// Until this format, every review of a workflow was about a pull request.
export const local = 19;

// Until this format, only a person or the Chief of Staff wrote to a blocked agent.
export const restarts = 20;

// Until this format, no task had a conversation, and each final check was a new agent.
export const talks = 21;

// Until this format, no workflow began with a design, and only the owner approved one.
export const designs = 22;

// Until this format, a blocked agent got one answer for everything, only after its turn, and
// nobody answered one that writes a design. A prompt had `shortPrompt` characters at most.
export const questions = 23;

const shortPrompt = 8192;

// The same until projects without a service, whose prompts have the text of the owner.
const longPrompt = 9216;

// The first format that can read each prompt of a launch or of the steps of a task.
const promptsSince = (value: unknown): number =>
  typeof value !== "object" || value === null
    ? 0
    : Math.max(
        0,
        ...Object.entries(value).map(([key, part]) =>
          key === "prompt" && typeof part === "string"
            ? part.length > longPrompt
              ? onThisMac
              : part.length > shortPrompt
                ? questions
                : 0
            : promptsSince(part),
        ),
      );

// Until this format, no agent said how a task without a pull request ended.
export const endings = 24;

// Until this format, every project had an agent tool, a list of tasks and a code service.
export const onThisMac = 25;

// Until this format, no bot looked at the interface.
const screens = 26;

// Until this format, no agent proposed or tested the principles of a project.
export const compass = 27;

// Until this format, nobody tested a reviewer on known bugs.
const bugTests = 28;

// Until this format, a reviewer of a workflow did the only review of its kind, and no bot
// checked the tests of a change.
const testChecks = 29;

// Until this format, no step of a plan started from code that was not merged yet.
export const early = 30;

// Until this format, no agent tested if an idea is worth it.
export const ideas = 31;

// Until this format, no bot looked at the whole project, and no rule was a structure or a
// type.
export const garden = 32;

// Until this format, a branch had the same name on this Mac and on the code service.
export const branchNames = 33;

// Until this format, the pull request of an early task always opened after the merge below.
export const stacked = 34;

// Until this format, a bot had one of two tools, and the ID of a model named no place.
export const anyTool = 35;

// Until this format, every project and every agent was on this Mac.
export const computers = 36;

// Until this format, no task became a few sub tasks.
export const splits = 37;

// Until this format, no command of the owner read a task list.
export const ownCommands = 38;

// Until this format, the owner could not write the job of a bot.
export const ownBots = 39;

// Until this format, nobody else approved a design when the owner did not answer.
export const ownerFirst = 40;

// What older releases can read. It is a fact about them, not a list of the tools.
const olderTools = ["claude", "codex"];
const olderOption = /^[a-zA-Z0-9][a-zA-Z0-9._\[\]-]{0,127}$/;

// The first format that can read each tool, model and level of reasoning in a value.
export function toolSince(value: unknown): number {
  if (typeof value !== "object" || value === null) return 0;
  const { provider, model, reasoning } = value as Record<string, unknown>;
  const isNew =
    typeof provider === "string" &&
    (!olderTools.includes(provider) ||
      [model, reasoning].some(
        (id) => typeof id === "string" && !olderOption.test(id),
      ));
  return isNew ? anyTool : Math.max(0, ...Object.values(value).map(toolSince));
}

// The first format that has this blocked agent. Until reviews in Ducky, nobody answered an
// agent that reviews or fixes the findings.
export const blockSince = ({ answer, asked, events, step }: Block) =>
  step === "update"
    ? early
    : answer || asked || step === "design"
      ? questions
      : events.some((e) => e.kind === "sent" && e.by === "ducky")
        ? restarts
        : step === "review" || step === "fix"
          ? local
          : blocks;

// The first format with each use, without those from before the formats.
const usesSince: Partial<Record<ProfileId, number>> = {
  "code-simplifier": withKinds,
  "docs-writer": withKinds,
  "docs-reviewer": withKinds,
  "docs-updater": withKinds,
  "lesson-finder": lessons,
  "block-checker": blocks,
  "block-fixer": blocks,
  "security-fixer": security,
  "security-finder": security,
  "security-reviewer": security,
  "task-lead": talks,
  "design-checker": designs,
  "result-checker": endings,
  "interface-reviewer": screens,
  "compass-finder": compass,
  "compass-writer": compass,
  "compass-tester": compass,
  "commit-reviewer": bugTests,
  "finding-matcher": bugTests,
  "test-checker": testChecks,
  "idea-evaluator": ideas,
  "cleanup-finder": garden,
  "task-researcher": splits,
  "task-splitter": splits,
  "own-reader": ownBots,
  "own-writer": ownBots,
  "start-chooser": ownBots,
};

// The same for each kind, without those that came with the kinds.
const kindsSince: Partial<Record<KindId, number>> = {
  guardian: security,
  designer: screens,
  gardener: garden,
  "own-job": ownBots,
};

export const raiseForBot = (
  db: DatabaseSync,
  { kind, settings }: { kind: KindId; settings?: unknown },
) =>
  raiseFormat(db, Math.max(kindsSince[kind] ?? withKinds, toolSince(settings)));

// Whether a release that wrote this format knows a use.
export const knowsUse = (format: number, use: ProfileId) =>
  (usesSince[use] ?? 0) <= format;

// The same for an approved launch and what follows it.
export const knowsLaunch = (format: number, launch: ApprovedLaunch) => {
  const { cleanup, computer, designer, profile, undesigned, workflow } = launch;
  return (
    (!computer || format >= computers) &&
    (!(cleanup || workflow?.final?.check.cleanup) || format >= garden) &&
    promptsSince(launch) <= format &&
    toolSince(launch) <= format &&
    ((!designer && !undesigned) || format >= designs) &&
    (!workflow?.update || format >= early) &&
    (!workflow?.local ||
      format >= (workflow.local.stays ? onThisMac : local)) &&
    [profile, ...(workflow?.review ?? []).map((r) => r.profile)].every((use) =>
      knowsUse(format, use),
    )
  );
};

// An agent can get a use without a bot too.
export const raiseForUse = (db: DatabaseSync, use: ProfileId) =>
  raiseFormat(db, usesSince[use] ?? 0);

type Steps = {
  design?: unknown;
  review?: (string | { profile: ProfileId })[];
  // What the reviewers of a saved workflow do, when that is not the usual.
  uses?: Record<string, ProfileId>;
  final?: { check?: { cleanup?: true } } | string;
  local?: { stays?: true };
  update?: unknown;
};

// For the bots of a workflow, or the steps of a task. Until format 9, it had three
// reviewers at most, and until format 11 no final check.
const stepsSince = (steps: Steps = {}) => {
  const { design, review = [], uses, final, local: inDucky, update } = steps;
  return Math.max(
    design ? designs : 0,
    update ? early : 0,
    inDucky ? (inDucky.stays ? onThisMac : local) : 0,
    review.length > 3 ? 9 : 0,
    final ? 11 : 0,
    typeof final === "object" && final.check?.cleanup ? garden : 0,
    promptsSince(steps),
    toolSince(steps),
    uses ? testChecks : 0,
    // The bots of a workflow raised it themselves.
    ...review.map((step) =>
      typeof step === "string" ? 0 : (usesSince[step.profile] ?? 0),
    ),
  );
};

export const raiseForSteps = (db: DatabaseSync, steps?: Steps) =>
  raiseFormat(db, stepsSince(steps));

// Reads the format once for all of them, because a plan can have many.
export const raiseForLaunch = (
  db: DatabaseSync,
  ...launches: ApprovedLaunch[]
) =>
  raiseFormat(
    db,
    Math.max(
      0,
      ...launches.map((launch) =>
        Math.max(
          usesSince[launch.profile] ?? 0,
          launch.cleanup ? garden : 0,
          launch.computer ? computers : 0,
          stepsSince({
            ...launch.workflow,
            design: launch.designer ?? launch.undesigned,
          }),
          promptsSince(launch),
          toolSince(launch),
        ),
      ),
    ),
  );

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
  if (steps.some((s) => s.after.some((a) => a.until === "code")))
    raiseFormat(db, early);
}
