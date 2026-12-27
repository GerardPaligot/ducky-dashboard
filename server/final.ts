// The end of a workflow: what comes next after each final check, and the merge that
// Ducky does by itself.
import {
  checkLimit,
  checksInRow,
  checkState,
  filesToAsk,
  lastCheck,
  sendBacks,
  timesSent,
} from "../shared/final.ts";
import { repositoryOf } from "../shared/links.ts";
import {
  historyLength,
  type Check,
  type CheckEvent,
  type CheckHistory,
} from "../shared/schema/checks.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Hidden } from "./linked.ts";
import { merge, NotYet } from "./merge.ts";
import { Refusal } from "./refusal.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type Checked } from "./storage/workflows.ts";
import { alone } from "./worktrees.ts";
import { type Turn } from "./workflows.ts";

// GitHub starts the CI of a new commit after some seconds. Without any after this time,
// the pull request has none.
const ciStarts = 2 * 60_000;

// After a merge, GitHub still gives its old answer about the conflicts of the others.
const settles = 60_000;

// GitHub has decided long before, so nothing comes any more.
const decidesWithin = 30 * 60_000;

// What passes by itself takes less. A computer that runs CI can be off for a night.
export const waitsFor = 24 * 60 * 60_000;

// An answer of GitHub can get lost several times.
const attempts = 3;

export const undecided =
  "GitHub has not decided if the pull request has conflicts. Ducky waits.";

export type FinalFacts = {
  now: number;
  // The agent of the last check, or the one that got the work back since.
  turn: Turn;
  // The agent that wrote the code.
  code: Turn;
  pull: {
    number: number;
    head: string;
    into?: string;
    draft?: boolean;
    conflicts?: boolean;
    ci?: PR["ci"];
  };
  // An agent works on the branch, whoever started it.
  fixing?: boolean;
  // When Ducky first saw this commit.
  seenAt: number;
  // Ducky merges after this answer.
  merges: boolean;
  // When Ducky last asked for a merge in this repository.
  mergedAt?: string;
};

export type FinalStep =
  // `agent` while an agent of this step works, or can.
  | { kind: "wait"; note?: string; you?: true; agent?: true; hidden?: Hidden }
  | { kind: "ready" }
  | { kind: "stop"; reason: string }
  // Something that needs no agent. What comes next follows from it.
  | { kind: "note"; event: CheckEvent }
  | { kind: "check" | "send" | "merge" };

const wait = (note?: string): FinalStep => ({ kind: "wait", note });

const forYou = (note: string): FinalStep => ({ kind: "wait", note, you: true });

export const asked = (reason: string, now = Date.now()): CheckEvent => ({
  ...{ kind: "asked", reason },
  at: new Date(now).toISOString(),
});

// Why the commit cannot be checked yet.
function notYet(facts: FinalFacts): FinalStep | undefined {
  const { now, pull, seenAt } = facts;
  if (pull.draft)
    return forYou(`#${pull.number} is a draft. Mark it ready for review.`);
  if (pull.conflicts)
    return forYou(
      `#${pull.number} has conflicts. Solve them, then the final check follows.`,
    );
  const long = now - seenAt > waitsFor;
  if (pull.conflicts === undefined)
    return long
      ? { kind: "stop", reason: "GitHub does not say if it has conflicts." }
      : wait(undecided);
  if (pull.ci === "pending")
    return long
      ? { kind: "stop", reason: "CI did not end after a day." }
      : wait("CI is running.");
  if (!pull.ci && now - seenAt < ciStarts)
    return wait("Ducky waits for CI to start.");
  return whileCoding(facts);
}

export const authorWorks = ({
  note,
  unread,
}: Extract<Turn, { kind: "working" }>) =>
  unread ? note : "The agent that wrote the code is working.";

const whileCoding = ({ code, fixing }: FinalFacts) =>
  code.kind === "working"
    ? wait(authorWorks(code))
    : fixing
      ? wait("An agent is fixing this pull request.")
      : undefined;

// Why nothing came from an agent that is over.
const over = (turn: Turn, done: string) =>
  turn.kind === "lost"
    ? turn.reason
    : turn.kind === "unsure"
      ? turn.note
      : done;

// What the final phase of a workflow does now. It only reads its arguments. Every other
// step ended, and no conflict is left that Ducky solves.
export function decideFinal(run: Run, facts: FinalFacts): FinalStep {
  const { now, turn, pull, merges } = facts;
  const mergedAt = Date.parse(facts.mergedAt ?? "") || -Infinity;
  const last = lastCheck(run);
  const state = last && checkState(last);
  const note = (event: CheckEvent): FinalStep => ({ kind: "note", event });
  const ask = (reason: string) => note(asked(reason, now));
  const started = turn.kind !== "none";
  // Only the owner starts another one, also for a commit that is newer.
  const spent = checksInRow(run) >= checkLimit;
  if (spent && state?.kind === "asks") return { kind: "ready" };
  if (spent && state?.kind === "outdated")
    return ask(
      `Ducky already did ${checkLimit} final checks, and each time a new commit came. Look who pushes them.`,
    );
  if (
    !state ||
    state.kind === "again" ||
    state.kind === "outdated" ||
    (state.kind === "checking" && !started)
  )
    return notYet(facts) ?? { kind: "check" };
  const moved = pull.head !== last.head;
  const decided = state.kind === "merge" || state.kind === "asks";
  if (!moved && decided && run.state.kind === "ready") return { kind: "ready" };
  // The words of the owner go to the author whatever the commit is.
  if (state.kind === "sent" && !started && (!moved || state.text !== undefined))
    return { kind: "send" };
  // It is told as one end, so its agent is at rest before anything else happens.
  if (turn.kind === "working")
    return { kind: "wait", note: turn.note, agent: true };
  const acts = state.kind === "checking" || state.kind === "sent";
  if (turn.kind === "lost" && turn.hidden && (acts || moved))
    return { kind: "wait", hidden: turn.hidden, agent: true };
  if (moved) return note({ kind: "outdated", at: new Date(now).toISOString() });
  // GitHub can show a push late.
  if (acts && "rested" in turn && !turn.rested)
    if (state.kind === "sent" || turn.kind === "unsure")
      return { kind: "wait", agent: true };
  switch (state.kind) {
    case "checking":
      return ask(
        "The final check gave no answer. " +
          over(turn, "Its agent ended without one."),
      );
    case "sent":
      return ask(
        "The agent that got the work back pushed nothing. " +
          over(turn, "Read its answer."),
      );
    case "back":
      return timesSent(run) >= sendBacks
        ? ask(
            `Ducky already sent this work back ${sendBacks} times, and something is still missing. ${state.reason}`,
          )
        : { kind: "send" };
    case "merging":
      if (!merges)
        return ask(
          "Ducky asked GitHub to merge this pull request, and it is still open.",
        );
      if (last.events.filter((e) => e.kind === "merging").length >= attempts)
        return ask(
          `Ducky asked GitHub ${attempts} times to merge this pull request, and it is still open.`,
        );
      break;
    case "merge":
      if (!merges) return { kind: "ready" };
      break;
    default:
      return { kind: "ready" };
  }
  if (pull.into !== last.base)
    return ask(
      `Its base branch changed from ${last.base} to ${pull.into} since the final check.`,
    );
  if (now - mergedAt < settles)
    return wait(
      state.kind === "merging"
        ? "GitHub did not confirm the merge yet. Ducky checks it again."
        : "Ducky just merged another pull request. It waits until GitHub knows if this one has conflicts.",
    );
  if (pull.conflicts === undefined)
    return now - Math.max(mergedAt, Date.parse(last.answer!.at)) > decidesWithin
      ? ask("GitHub does not say if the pull request has conflicts.")
      : wait(undecided);
  return whileCoding(facts) ?? { kind: "merge" };
}

export type Merged = Extract<CheckEvent, { kind: "merged" }>;

// Who merged a pull request with this last commit, once its workflow has a check of it.
export function mergeOf(run: Run, head?: string): Merged | undefined {
  const last = lastCheck(run);
  if (!last?.answer || last.head !== head) return;
  const { kind } = checkState(last);
  if (kind === "merged") return;
  return {
    ...{ kind: "merged", at: new Date().toISOString() },
    by: kind === "merging" ? "ducky" : "you",
  };
}

// Reads everything again, then merges what was checked. The answer says why not, and
// `passes` when waiting can change that. Several merges in a project wait for each other.
export const mergeChecked = (
  services: Services,
  merges: Stores["merges"],
  url: string,
  { head, base }: Check,
  {
    mergedAt,
    stopped,
    guarded,
    begin,
  }: {
    // The last merge of the repository that the decision knew.
    mergedAt?: string;
    // These run just before the merge, with no wait in between. First why it must not
    // happen now.
    stopped: () => string | undefined;
    guarded: () => string[];
    // Records it. False when something else happened to the check.
    begin: () => boolean;
  },
): Promise<{ reason: string; passes: boolean } | undefined> => {
  const repository = repositoryOf(url)!;
  return alone("merges " + repository, async () => {
    const method = merges.lastMethod(repository);
    if (!method)
      return {
        reason:
          "You never merged a pull request of this repository in Ducky, so it does not know which way you want.",
        passes: false,
      };
    try {
      // Before the rest, because GitHub protects only the commit. The comments, CI and the
      // base branch have to be the last things that Ducky reads.
      const files = await services
        .readChangedFiles(repository, Number(url.split("/").at(-1)))
        .catch(() => {
          throw new NotYet(502, "Ducky could not read the changed files.");
        });
      await merge(
        services,
        merges,
        { url, head, base, method },
        ({ unresolved }, facts) => {
          const reason = stopped();
          if (reason) throw new NotYet(409, reason);
          if (merges.lastAt(repository) !== mergedAt)
            throw new NotYet(409, "Ducky just merged another pull request.");
          if (unresolved === undefined)
            throw new NotYet(502, "Ducky could not read the comments.");
          if (unresolved)
            throw new Refusal(
              409,
              unresolved === 1
                ? "A comment is not resolved."
                : `${unresolved} comments are not resolved.`,
            );
          if (files.length !== facts.files)
            throw new Refusal(
              409,
              `GitHub lists ${files.length} of its ${facts.files} changed files, so Ducky cannot check them all.`,
            );
          const guardedFile = filesToAsk(files, guarded());
          if (guardedFile) throw new Refusal(409, guardedFile);
          if (!begin()) throw new NotYet(409, "The final check changed.");
        },
      );
    } catch (error) {
      return {
        reason:
          error instanceof Refusal
            ? error.message
            : "Ducky could not check everything it needs.",
        passes: !(error instanceof Refusal) || error instanceof NotYet,
      };
    }
  });
};

// The last answers in each checkout, and how often the owner agreed with "Merge".
export function historyOf(
  runs: Checked[],
  projects: Pick<DuckyProject, "id" | "sourceId">[],
): CheckHistory[] {
  const answers = runs
    .flatMap(({ id, checks = [], projectId, pull, title }) => {
      const project = projects.find((p) => p.id === projectId);
      if (!project || !pull) return [];
      return checks.flatMap((check) =>
        check.answer
          ? [{ sourceId: project.sourceId, runId: id, title, pull, check }]
          : [],
      );
    })
    .sort(
      (a, b) => Date.parse(b.check.answer!.at) - Date.parse(a.check.answer!.at),
    );
  return [...new Set(answers.map((a) => a.sourceId))].map((sourceId) => {
    const own = answers.filter((a) => a.sourceId === sourceId);
    const merge = own.filter(({ check }) => check.answer!.kind === "merge");
    return {
      sourceId,
      last: own
        .slice(0, historyLength)
        .map(({ sourceId: _, ...answer }) => answer),
      merge: merge.length,
      agreed: merge.filter(({ check }) => {
        const state = checkState(check);
        return state.kind === "merged" && state.by === "you";
      }).length,
    };
  });
}
