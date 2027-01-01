// The end of a workflow: what comes next after each final check, and the merge that
// Ducky does by itself.
import { codeName } from "../services/index.ts";
import {
  askOf,
  checkLimit,
  checksInRow,
  checkState,
  filesToAsk,
  lastCheck,
  restartedCheck,
  sendBacks,
  timesAsked,
  timesSent,
} from "../shared/final.ts";
import { codeNameAt, numberOf, repositoryOf } from "../shared/links.ts";
import { type Check, type CheckEvent } from "../shared/schema/checks.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Hidden } from "./linked.ts";
import { merge, NotYet } from "./merge.ts";
import { Refusal } from "./refusal.ts";
import { type Services } from "./services.ts";
import { heldUntil } from "./slots-rules.ts";
import { type Stores } from "./storage/index.ts";
import { canGoOn } from "./turns.ts";
import { alone } from "./worktrees.ts";
import { type Turn } from "./workflows-types.ts";

// The code service starts the CI of a new commit after some seconds. Without any after
// this time, the pull request has none.
const ciStarts = 2 * 60_000;

// After a merge, the code service still gives its old answer about the conflicts of the
// others.
const settles = 60_000;

// The code service has decided long before, so nothing comes any more.
const decidesWithin = 30 * 60_000;

// What passes by itself takes less. A computer that runs CI can be off for a night.
export const waitsFor = 24 * 60 * 60_000;

// An answer of the code service can get lost several times.
const attempts = 3;

export const undecided = `${codeName()} has not decided if the pull request has conflicts. Ducky waits.`;

// The service that has the pull request of a workflow.
const serviceOf = ({ pull }: Run) => codeNameAt(pull?.url ?? "");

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
  // Ducky starts an agent that failed again.
  again?: boolean;
  // The conversation of the task never read the message of this check, or is gone.
  unread?: boolean;
  // A review in Ducky found something, or got an answer, since the last check began.
  newer?: boolean;
  // When Ducky first saw this commit.
  seenAt: number;
  // Ducky merges after this answer.
  merges: boolean;
  // When Ducky last asked for a merge in this repository.
  mergedAt?: string;
  // When the default branch last held back this merge, or the limit of the code service
  // all of it.
  heldAt?: number;
  // The work stays on this Mac, so it has no CI, no conflicts that anybody knows and no
  // merge.
  stays?: true;
};

export type FinalStep =
  // `agent` while an agent of this step works, or can.
  | {
      kind: "wait";
      note?: string;
      you?: true;
      ci?: true;
      agent?: true;
      hidden?: Hidden;
    }
  | { kind: "ready" }
  | { kind: "stop"; reason: string }
  // Something that needs no agent. What comes next follows from it.
  // `blocked` when its agent failed, or ended its turn, and pushed nothing.
  | { kind: "note"; event: CheckEvent; blocked?: true }
  | { kind: "check" | "send" | "merge" };

const wait = (note?: string): FinalStep => ({ kind: "wait", note });

const forCi = (note: string): FinalStep => ({ kind: "wait", note, ci: true });

const forYou = (note: string): FinalStep => ({ kind: "wait", note, you: true });

export const asked = (reason: string, now = Date.now()) => ({
  ...{ kind: "asked" as const, reason },
  at: new Date(now).toISOString(),
});

// Why the commit cannot be checked yet.
function notYet(run: Run, facts: FinalFacts): FinalStep | undefined {
  const { heldAt = 0, now, pull, seenAt } = facts;
  if (facts.stays) return whileCoding(facts);
  if (pull.draft)
    return forYou(`#${pull.number} is a draft. Mark it ready for review.`);
  if (pull.conflicts)
    return forYou(
      `#${pull.number} has conflicts. Solve them, then the final check follows.`,
    );
  const long = now - Math.max(heldAt, seenAt, heldUntil(run, now)) > waitsFor;
  if (pull.conflicts === undefined)
    return long
      ? {
          kind: "stop",
          reason: `${serviceOf(run)} does not say if it has conflicts.`,
        }
      : wait(undecided);
  if (pull.ci === "pending")
    return long
      ? { kind: "stop", reason: "CI did not end after a day." }
      : forCi("CI is running.");
  if (!pull.ci && now - seenAt < ciStarts)
    return forCi("Ducky waits for CI to start.");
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

// Ducky asked the owner after too many checks. Only the owner starts another one, also
// for a commit that is newer.
export function isSpent(run: Run) {
  const last = lastCheck(run);
  return (
    !!last && checksInRow(run) >= checkLimit && checkState(last).kind === "asks"
  );
}

// What the final phase of a workflow does now. It only reads its arguments. Every other
// step ended, and no conflict is left that Ducky solves.
export function decideFinal(run: Run, facts: FinalFacts): FinalStep {
  const { now, turn, pull, merges, newer } = facts;
  const mergedAt = Date.parse(facts.mergedAt ?? "") || -Infinity;
  const last = lastCheck(run);
  const state = last && checkState(last);
  const note = (event: CheckEvent): FinalStep => ({ kind: "note", event });
  const ask = (reason: string) => note(asked(reason, now));
  const started = turn.kind !== "none";
  if (isSpent(run)) return { kind: "ready" };
  if (checksInRow(run) >= checkLimit && state?.kind === "outdated")
    return ask(
      `Ducky already did ${checkLimit} final checks, and each time ${
        timesAsked(run)
          ? "a new commit or an answer came. Read what they asked for."
          : last!.events.some((e) => e.kind === "outdated" && e.unchanged)
            ? "something was missing or changed. Read what they asked for."
            : "a new commit came. Look who pushes them."
      }`,
    );
  if (
    !state ||
    state.kind === "again" ||
    state.kind === "outdated" ||
    (state.kind === "checking" && !started)
  )
    return notYet(run, facts) ?? { kind: "check" };
  const moved = pull.head !== last.head;
  const decided = state.kind === "merge" || state.kind === "asks";
  if (!moved && !newer && decided && run.state.kind === "ready")
    return { kind: "ready" };
  // The words of the owner go to the author whatever the commit is.
  const unsent = state.kind === "sent" && !started;
  const isLate = state.kind === "sent" && !!state.late;
  if (unsent && (!moved || (state.text !== undefined && !isLate)))
    return { kind: "send" };
  // It is told as one end, so its agent is at rest before anything else happens.
  if (turn.kind === "working")
    return { kind: "wait", note: turn.note, agent: true };
  const acts = state.kind === "checking" || state.kind === "sent";
  if (turn.kind === "lost" && turn.hidden && (acts || moved))
    return { kind: "wait", hidden: turn.hidden, agent: true };
  if (moved)
    return note({
      ...{ kind: "outdated", at: new Date(now).toISOString() },
      ...(unsent && isLate && { unsent: true }),
    });
  // The code service can show a push late.
  if (acts && "rested" in turn && !turn.rested)
    if (state.kind === "sent" || turn.kind === "unsure")
      return { kind: "wait", agent: true };
  // Its answer knows nothing of that.
  if (newer && (decided || state.kind === "merging"))
    return note({
      ...{ kind: "again", newer: true },
      at: new Date(now).toISOString(),
    });
  switch (state.kind) {
    case "checking": {
      const reason =
        "The final check gave no answer. " +
        over(turn, "Its agent ended without one.");
      // Its key ended with its turn, so it needs another message. One that was lost needs
      // another conversation, and that is nothing to decide.
      return ((facts.again && canGoOn(turn)) || facts.unread) &&
        !restartedCheck(run) &&
        checksInRow(run) < checkLimit
        ? note({
            ...{ kind: "again", failed: reason },
            at: new Date(now).toISOString(),
          })
        : ask(reason);
    }
    case "sent":
      // Its report says what it found, and no report says it too. Another check decides.
      if (askOf(last) && state.text === undefined)
        return note({
          ...{ kind: "outdated", reported: true },
          at: new Date(now).toISOString(),
        });
      // Such as a new description of the pull request. An agent that failed or that somebody
      // stopped did not finish it.
      if (
        last.answer?.newCommit === false &&
        state.text === undefined &&
        turn.kind === "done" &&
        !facts.stays
      )
        return note({
          ...{ kind: "outdated", unchanged: true },
          at: new Date(now).toISOString(),
        });
      return {
        kind: "note",
        event: asked(
          `The agent that got the work back ${facts.stays ? "committed" : "pushed"} nothing. ` +
            over(turn, "Read its answer."),
          now,
        ),
        ...(canGoOn(turn) && { blocked: true }),
      };
    case "back":
      return !last.answer!.talk && !askOf(last) && timesSent(run) >= sendBacks
        ? ask(
            `Ducky already sent this work back ${sendBacks} times, and something is still missing. ${state.reason}`,
          )
        : { kind: "send" };
    case "merging":
      if (!merges)
        return ask(
          `Ducky asked ${serviceOf(run)} to merge this pull request, and it is still open.`,
        );
      if (last.events.filter((e) => e.kind === "merging").length >= attempts)
        return ask(
          `Ducky asked ${serviceOf(run)} ${attempts} times to merge this pull request, and it is still open.`,
        );
      break;
    case "merge":
      if (!merges) return { kind: "ready" };
      break;
    default:
      return { kind: "ready" };
  }
  if (pull.into !== last.base)
    return note({
      ...asked(
        `Its base branch changed from ${last.base} to ${pull.into} since the final check.`,
        now,
      ),
      unchecked: true,
    });
  if (now - mergedAt < settles)
    return wait(
      state.kind === "merging"
        ? `${serviceOf(run)} did not confirm the merge yet. Ducky checks it again.`
        : `Ducky just merged another pull request. It waits until ${serviceOf(run)} knows if this one has conflicts.`,
    );
  if (pull.conflicts === undefined)
    return now -
      Math.max(mergedAt, facts.heldAt ?? 0, Date.parse(last.answer!.at)) >
      decidesWithin
      ? ask(`${serviceOf(run)} does not say if the pull request has conflicts.`)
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
    taskId,
    mergedAt,
    onlyYou,
    stopped,
    guarded,
    begin,
  }: {
    // Absent for work without a task.
    taskId?: string;
    // The last merge of the repository that the decision knew.
    mergedAt?: string;
    // Reads why only a click of the owner merges it. It never throws.
    onlyYou: () => Promise<string | undefined>;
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
      // Before the rest, because the code service protects only the commit. The comments,
      // CI and the base branch have to be the last things that Ducky reads.
      const files = await services
        .readChangedFiles(repository, numberOf(url))
        .catch(() => {
          throw new NotYet(502, "Ducky could not read the changed files.");
        });
      const decider = { by: "ducky" as const, taskId };
      await merge(
        services,
        merges,
        { url, head, base, method },
        decider,
        async () => {
          const needsYou = await onlyYou();
          return ({ unresolved }, facts) => {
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
                `${codeName(repository)} lists ${files.length} of its ${facts.files} changed files, so Ducky cannot check them all.`,
              );
            const guardedFile = filesToAsk(files, guarded());
            if (guardedFile) throw new Refusal(409, guardedFile);
            if (needsYou) throw new Refusal(409, needsYou);
            if (!begin()) throw new NotYet(409, "The final check changed.");
          };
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
