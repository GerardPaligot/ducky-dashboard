import { isHeldBack } from "../shared/waiting.ts";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { checkState, lastCheck } from "../shared/final.ts";
import { isImproving } from "../shared/improvements.ts";
import { launchesOn } from "../shared/launches.ts";
import { whySkipped } from "../shared/rules.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { type ProfileId } from "../shared/schema/profiles.ts";
import { type Reviewed, type Run } from "../shared/schema/workflows.ts";
import { triggers } from "../shared/workflows-bots.ts";
import {
  canReview,
  reviewersOfRun,
  resumedState,
} from "../shared/workflows-runs.ts";
import { authorWorks } from "./final.ts";
import { type Worktrees } from "./git.ts";
import { ownChange, ownWork } from "./own-changes.ts";
import { heard } from "./local.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { ok, refuse } from "./route.ts";
import { type Services } from "./services.ts";
import { silent } from "./slots.ts";
import { type Stores } from "./storage/index.ts";
import {
  beforeLate,
  noCode,
  isAtWork,
  isStarted,
  reviewing,
  still,
  stop,
  wait,
} from "./turns.ts";
import { type Turns } from "./workflows-agents.ts";
import { toFix, unposted } from "./workflows-findings.ts";
import { type Starts } from "./workflows-starts.ts";
import { changed, listed, queueAt } from "./workflows-states.ts";
import {
  type Decision,
  type Facts,
  type Next,
  type Pull,
  type Review,
  type Round,
  type Turn,
} from "./workflows-types.ts";

// The late reviewers wait until the others ended.
export function followLate(run: Run, facts: Facts): Decision {
  const pull = facts.pull === "unread" ? undefined : facts.pull;
  return (
    beforeLate(run, facts) ??
    (pull
      ? { kind: "start", step: "review", pull, findings: [] }
      : wait("review", noCode))
  );
}

export function followReviews(run: Run, facts: Facts): Decision {
  const { state } = run;
  const { changes, findings, reviewed, reviews, turns } = facts;
  const at = "step" in state ? state.step : "code";
  const pull = facts.pull === "unread" ? undefined : facts.pull;
  // The state can be older than the start, after a crash.
  const step = at === "fix" ? at : "review";
  const moved = stop(
    step,
    reviewed
      ? "The pull request has new commits since the review started."
      : "Ducky cannot tell which commit the review that you started is about.",
  );
  if (pull && pull.head !== reviewed) return moved;
  const held = reviewing(run, reviews.filter(isStarted));
  if (held?.kind === "stopped") return held;
  if (!reviews.every(isStarted))
    return pull
      ? { kind: "start", step: "review", pull, findings: [] }
      : wait(step, noCode);
  if (held) return held;
  if (changes === "unread")
    return still(
      run,
      step,
      "Ducky cannot read the worktree of the pull request.",
    );
  if (changes?.length)
    // The author can work there again, and then the changes can be its own.
    return turns.code.kind === "working"
      ? wait(step, authorWorks(turns.code))
      : stop(
          step,
          [
            "The worktree of the pull request changed since the reviews started, so nothing was sent to the author.",
            ...changes,
          ].join(" "),
        );
  const posting = reviews.filter((r) => r.posts);
  if (!posting.length)
    return { kind: "ready", note: unposted(reviews).join(" ") };
  if (!pull || !findings || findings === "unread") return wait(step, noCode);
  if (findings.head !== reviewed) return moved;
  return toFix(run, facts, posting);
}

// What the run remembers of a reviewer. It stays when its tool does not answer, or no
// longer has the agent.
export function reviewedAs(
  turn: Turn,
  before: Reviewed | undefined,
  at?: string,
) {
  // Its tool shows nothing of the project now, so it can still work.
  if (turn.kind === "lost" && turn.hidden) return before;
  const end =
    turn.kind === "done"
      ? "done"
      : turn.kind === "lost"
        ? "failed"
        : turn.kind === "unsure" && turn.rested
          ? "unsure"
          : undefined;
  if (before && (before.end === end || before.end === "done")) return before;
  if (end) return { end, at } satisfies Reviewed;
  return "unread" in turn ? before : undefined;
}

export function createReviews(
  services: Services,
  stores: Stores,
  {
    directory,
    startLocal,
    turnOf,
    wasStarted,
  }: { directory: Directory } & Pick<Starts, "startLocal" | "wasStarted"> &
    Pick<Turns, "turnOf">,
) {
  const { bots, projects, workflows } = stores;

  const reviewerOf = ({
    bot,
    comments,
  }: Pick<ApprovedLaunch, "bot" | "comments">) => ({
    name: bots.list().find((b) => b.id === bot?.id)?.name ?? "A reviewer",
    posts: !!comments,
  });

  // The reviews and the fix that the owner started since the workflow stopped stand for
  // the steps, so that Ducky starts neither again. The reviewers that finished, or that
  // still work on the same commit, stay. So do those that the owner started anyway.
  async function addOwnSteps(
    facts: Facts,
    pull: Pull,
    reviewed: Assignment[],
    fix: Assignment | undefined,
    { late, resumed: since, skipped }: Run,
    catalog: Catalog,
  ) {
    const anyway = late ?? skipped?.anyway ?? [];
    const work = {
      ...{ agents: catalog.agents, errors: {} },
      assignments: projects.allAssignments(),
      projects: projects.list(),
    };
    // The latest first.
    const own = (profiles: ProfileId[], ...after: (string | undefined)[]) =>
      launchesOn(pull, profiles, work).filter(
        (a) =>
          !a.workflow &&
          a.status !== "failed" &&
          after.every(
            (time) => !time || Date.parse(a.createdAt) > Date.parse(time),
          ),
      );
    const turn = async (record: Assignment): Promise<Turn> => {
      const found = await turnOf(record, catalog);
      // The owner can archive it, and the code service has what it did.
      return (found.kind === "lost" && found.gone) ||
        (found.kind === "unsure" && found.rested)
        ? { kind: "done", rested: true }
        : found;
    };
    // Of the others: a review of the owner that came after them counts, also when one that
    // was started anyway came later.
    const lastReview = reviewed
      .filter((r) => late || !anyway.includes(r.requestId))
      .map((r) => r.createdAt)
      .sort((a, b) => Date.parse(a) - Date.parse(b))
      .at(-1);
    const { uses } = triggers.find((t) => t.id === "review")!;
    const [reviewing, ...others] = own(uses, since, lastReview);
    if (reviewing) {
      const { revision } = reviewing;
      const stays = ({ requestId, turn }: Review) =>
        (turn.kind === "none" && anyway.includes(requestId!)) ||
        (reviewed.find((r) => r.requestId === requestId)?.revision ===
          revision &&
          (turn.kind === "done" ||
            turn.kind === "working" ||
            (turn.kind === "unsure" && !turn.rested) ||
            (turn.kind === "lost" && !!turn.hidden && !turn.gone)));
      const byOwner = async (record: Assignment): Promise<Review> => ({
        ...{ name: "The review that you started", posts: true },
        turn: await turn(record),
      });
      const [last, ...before] = await Promise.all(
        [reviewing, ...others.filter((a) => a.revision === revision)].map(
          byOwner,
        ),
      );
      facts.reviews = [
        ...facts.reviews.filter(stays),
        // An earlier one matters only while it works.
        ...before.filter((r) => r.turn.kind === "working"),
        last,
      ];
      facts.reviewed = revision;
      facts.reviewedByHand = true;
      // A fix that came after it is about its findings.
      if (fix && Date.parse(fix.createdAt) < Date.parse(reviewing.createdAt)) {
        facts.turns.fix = { kind: "none" };
        facts.fixAsked = true;
      }
    }
    const reviewedAt = reviewing?.createdAt ?? lastReview;
    const [mending] = own(
      ["findings-fixer", "review-fixer"],
      ...[since, reviewedAt, fix?.createdAt],
    );
    if (mending) {
      facts.turns.fix = await turn(mending);
      facts.fixAsked = undefined;
    }
  }

  // The reviewers only read, and nothing but their prompt says so. The author would take
  // what they left for its own work.
  async function changesOf(
    { resumed }: Run,
    sourceId: string,
    { branch }: Pull,
    revision: string | undefined,
    reviewed: Assignment[],
  ): Promise<Facts["changes"]> {
    const shared = new Set(
      reviewed.flatMap((r) =>
        r.worktreeId && r.revision === revision ? r.worktreeId : [],
      ),
    );
    if (!shared.size) return;
    const read = async (path: string, trees: Worktrees) => {
      const tree = trees.get(path);
      if (!tree || !existsSync(path))
        // The owner knows since the stop, and nothing is left to compare.
        return resumed
          ? []
          : ["It is gone. Choose Resume to continue without it."];
      const files = await services.git.uncommittedFiles(path);
      const changes = [
        tree.branch !== branch &&
          (tree.branch
            ? `It is on the branch ${tree.branch}.`
            : "It is on no branch."),
        tree.head !== revision && "It is at another commit.",
        files.length && `It has uncommitted changes in ${listed(files)}.`,
      ].filter((change) => typeof change === "string");
      return changes.length
        ? [...changes, "Look at it and undo this, then choose Resume."]
        : [];
    };
    try {
      const trees = await services.git.worktrees(sourceId);
      const found = [...shared].map((path) => read(path, trees));
      return (await Promise.all(found)).flat();
    } catch {
      return "unread";
    }
  }

  // Which reason of a reviewer the task shows. The page can link to a limit or an account. A tool that is missing counts as an account.
  // A limit comes first, because it keeps the rank of the reviewers that wait for a place.
  const weightOf = (next: Next) =>
    next.kind !== "waiting" || !next.queue
      ? 0
      : next.queue.by
        ? 2
        : isHeldBack(next.queue)
          ? 1
          : 0;

  // Which reviewers this commit does not need. Undefined when the code service has
  // another one now, or gives no answer until its limit ends. Without an answer about
  // every file, all of them review.
  async function findSkipped(
    { projectId, rules = {} }: Run,
    { head, number }: Pull,
  ): Promise<Run["skipped"]> {
    const commit = head!;
    const { repository } = projects.list().find((p) => p.id === projectId)!;
    try {
      const files = await services.readChangedFiles(repository, number);
      // Read last, so that the files are not from a commit before this one.
      const facts = await services.readMergeFacts(repository, number);
      if (facts.head !== commit) return;
      const reasons =
        files.length === facts.files
          ? Object.entries(rules).flatMap(([id, rule]) => {
              const reason = whySkipped(rule, files);
              return reason ? [[id, reason]] : [];
            })
          : [];
      return { commit, reasons: Object.fromEntries(reasons) };
    } catch {
      return services.limits.held() ? undefined : { commit, reasons: {} };
    }
  }

  // The same before there is a pull request, from Git.
  async function findSkippedHere(
    run: Run,
    commit: string,
  ): Promise<Run["skipped"]> {
    const { projectId, rules = {} } = run;
    const { sourceId } = projects.list().find((p) => p.id === projectId)!;
    const reasons: [string, string][] = [];
    try {
      const { files } = await ownChange(
        ...([services.git, sourceId, ownWork(run, commit)] as const),
      );
      for (const [id, rule] of Object.entries(rules)) {
        const reason = whySkipped(rule, files);
        if (reason) reasons.push([id, reason]);
      }
    } catch {
      return { commit, reasons: {} };
    }
    return { commit, reasons: Object.fromEntries(reasons) };
  }

  // The approved reviewers that did not start yet.
  const toReview = (run: Run) =>
    reviewersOfRun(run).filter((r) => !wasStarted("review", r.requestId));

  // All the reviewers start now, as far as there is room.
  async function startReviews(
    run: Run,
    { reviews }: Facts,
    begin: (approved: ApprovedLaunch) => Promise<Next>,
  ): Promise<{ next: Next; failed?: string }> {
    let held: Next | undefined;
    for (const approved of toReview(run)) {
      const { requestId } = approved;
      // A review of the owner took its place.
      if (
        reviews.some((r) => !r.requestId) &&
        !reviews.some((r) => r.requestId === requestId)
      )
        continue;
      const next = await begin(approved);
      if (wasStarted("review", requestId)) continue;
      // What holds one back, such as its tool, may not hold the others.
      if (next.kind !== "stopped") {
        if (!held || weightOf(next) > weightOf(held)) held = next;
        continue;
      }
      const { name } = reviewerOf(approved);
      return {
        next: { ...next, reason: `${name}: ${next.reason}` },
        failed: requestId,
      };
    }
    return { next: held ?? wait("review") };
  }

  // The reviewers of a commit that the code service does not have.
  async function reviewHere(round: Round) {
    const { catalog, change, checkedAt, facts, now, reviews } = round;
    change({ ...wait("review"), queue: queueAt(round.run, "review") });
    const { commit = "" } = round.run.local ?? {};
    if (
      Object.keys(round.run.rules ?? {}).length &&
      !facts.reviews.some(isStarted) &&
      round.run.skipped?.commit !== commit
    ) {
      const skipped = await findSkippedHere(round.run, commit);
      workflows.change(round.run.id, { skipped });
      round.run = workflows.run(round.run.id)!;
    }
    const { next, failed } = await startReviews(round.run, facts, (approved) =>
      startLocal(
        ...([round.run, { step: "review", commit }, approved] as const),
        ...([facts.branch!, catalog, checkedAt] as const),
      ),
    );
    if (failed) reviews[failed] = { end: "failed", at: now };
    change(next);
  }

  // The reviewers of a workflow that stopped, and that were not seen to end.
  const goingOn = ({ done, next, reviews, state }: Run) =>
    state.kind === "stopped" && !done?.includes("review")
      ? (next.review ?? []).filter(
          ({ requestId }) =>
            !reviews?.[requestId] && wasStarted("review", requestId),
        )
      : [];

  // The launches of the reviewers that sent their review to Ducky.
  const sentTo = (id: string) =>
    new Set(stores.local.reviews(id).map((r) => r.id));

  async function followReviewers({ id }: Run, catalog: Catalog) {
    const run = workflows.run(id)!;
    const reviews = { ...run.reviews };
    for (const approved of goingOn(run)) {
      const { requestId } = approved;
      const found = await turnOf(projects.assignment(requestId), catalog);
      const { turn } = run.next.local
        ? heard({ ...reviewerOf(approved), requestId, turn: found }, sentTo(id))
        : { turn: found };
      // An older run, or one that the owner took away, does not speak for it.
      const at =
        run.dismissed || !run.reviews ? undefined : new Date().toISOString();
      const reviewed = reviewedAs(turn, undefined, at);
      if (reviewed) reviews[requestId] = reviewed;
    }
    if (Object.keys(reviews).length > Object.keys(run.reviews ?? {}).length)
      workflows.review(id, reviews);
  }

  // The reviewers in Ducky that did not send their review, and whose agent does not work.
  // After a restore, only its tool can know that agent.
  async function idleReviewers({ id, next, reviews = {} }: Run) {
    const catalog = await directory();
    const sent = sentTo(id);
    const idle = new Set<string>();
    for (const { orchestrator, requestId } of next.review ?? []) {
      if (sent.has(requestId)) continue;
      const record = projects.assignment(requestId);
      const works = silent(catalog, orchestrator)
        ? !reviews[requestId]?.end
        : record
          ? isAtWork(await turnOf(record, catalog))
          : catalog.agents.some(
              (a) =>
                a.launchId === requestId &&
                ["running", "waiting"].includes(a.status),
            );
      if (!works) idle.add(requestId);
    }
    return idle;
  }

  // They start again, as new launches.
  function renewReviewers(
    { id, reviews = {}, ...run }: Run,
    idle: Set<string>,
  ) {
    const { checks, late, next, rules = {}, skipped } = run;
    const renewed = new Map([...idle].map((r) => [r, randomUUID()] as const));
    if (!renewed.size) return;
    const now = (requestId: string) => renewed.get(requestId) ?? requestId;
    const byLaunch = <T>(record: Record<string, T>) =>
      Object.fromEntries(
        Object.entries(record).map(([key, value]) => [now(key), value]),
      );
    workflows.change(id, {
      next: {
        ...next,
        review: next.review!.map((r) => ({
          ...r,
          requestId: now(r.requestId),
        })),
      },
      reviews: Object.fromEntries(
        Object.entries(reviews).filter(([key]) => !renewed.has(key)),
      ),
      rules: byLaunch(rules),
      late: late?.map(now),
      skipped: skipped && {
        ...skipped,
        reasons: byLaunch(skipped.reasons),
        anyway: skipped.anyway?.map(now),
      },
      // The check that asked for a proof still names its reviewer.
      ...(checks && {
        checks: checks.map((check) =>
          check.answer?.reviewer
            ? {
                ...check,
                answer: {
                  ...check.answer,
                  reviewer: now(check.answer.reviewer),
                },
              }
            : check,
        ),
      }),
    });
  }

  // Starts a reviewer that a rule skipped: with the others, or after they ended.
  function startAnyway(id: string, requestId: string) {
    const run = workflows.run(id)!;
    const { late, next, result, rules, skipped, state } = run;
    if (!skipped?.reasons[requestId] || !canReview(run)) return changed();
    if (isImproving(run))
      return refuse(
        409,
        "The author corrects improvements now. Start this reviewer after that.",
      );
    const last = lastCheck(run);
    const check = last && checkState(last);
    const without = <T>({ [requestId]: _, ...others }: Record<string, T>) =>
      others;
    const over =
      !!result ||
      state.kind === "ready" ||
      ["fix", "final"].includes(state.step) ||
      // The state can be older than the start, after a crash.
      (!late &&
        !!next.fix &&
        (next.local
          ? !!run.local?.sends?.length
          : !!wasStarted("fix", next.fix.requestId)));
    const waiting = late?.filter((r) => !over || !wasStarted("review", r));
    const more: Partial<Run> = {
      rules: without(rules ?? {}),
      skipped: {
        commit: skipped.commit,
        reasons: without(skipped.reasons),
        anyway: [...(skipped.anyway ?? []), requestId],
      },
      ...((over || late) && { late: [...(waiting ?? []), requestId] }),
      ...(over && {
        ...{ state: resumedState("review"), result: undefined },
        ...{ seen: undefined, seenHead: undefined },
      }),
    };
    // What the owner wrote still goes to the author. Any other answer is from before this
    // review, so another check follows it.
    const unsent =
      check?.kind === "sent" &&
      check.text !== undefined &&
      !wasStarted("final", check.requestId);
    if (last && !unsent && !["again", "outdated"].includes(check!.kind)) {
      const at = new Date().toISOString();
      workflows.note(id, last, { kind: "again", at }, more);
    } else workflows.change(id, more);
    return ok();
  }
  return {
    addOwnSteps,
    changesOf,
    findSkipped,
    followReviewers,
    goingOn,
    idleReviewers,
    renewReviewers,
    reviewHere,
    reviewerOf,
    sentTo,
    startAnyway,
    startReviews,
  };
}

export type Reviews = ReturnType<typeof createReviews>;
