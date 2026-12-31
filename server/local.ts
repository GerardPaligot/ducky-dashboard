// The steps of a task whose bots review in Ducky, before its pull request. `workflows.ts`
// starts what this decides, with the same limits as every other step.
import { type Disk, exists } from "./computers/disk.ts";
import { openBlock } from "../shared/blocked.ts";
import {
  countFindings,
  readyCommit,
  secretNote,
  unansweredIn,
} from "../shared/local.ts";
import { type Early } from "../shared/schema/early.ts";
import { type LocalFinding, type LocalWork } from "../shared/schema/local.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { type Run, type StepId } from "../shared/schema/workflows.ts";
import { canShare } from "../shared/workflows-steps.ts";
import { followStack, isOpening, type StackFacts } from "./early-stacks.ts";
import { type Below, byHand, endOf, type Update } from "./early-updates.ts";
import { authorWorks } from "./final.ts";
import { type Git } from "./git.ts";
import {
  type Catalog,
  defaultBranch,
  noDefaultBranch,
  forkHere,
} from "./orchestrators/index.ts";
import { listed } from "./workflows-states.ts";
import { ownStart } from "./own-changes.ts";
import {
  beforeLate,
  blockedAt,
  git as unreadGit,
  noCode,
  hasEnded,
  isAtWork,
  isStarted,
  pending,
  reviewing,
  still,
  stop,
  wait,
} from "./turns.ts";
import {
  type Decision,
  type Facts,
  type Next,
  type Pull,
  type Review,
  type Turn,
  type Waiting,
} from "./workflows-types.ts";
import { isInside } from "./worktrees.ts";

// What the reviewers read, and where that change starts.
export type Work = Required<Pick<LocalWork, "commit" | "start" | "base">>;

// What Git, the tools and the findings say about a review in Ducky.
export type LocalFacts = {
  findings: LocalFinding[];
  // What can be reviewed now, or why nothing can. Only while a reviewer needs it.
  ready?: Work | { reason: string } | "unread";
  // The last commit of the worktree of the work, and what is in the way of the next agent
  // there, in sentences. Only once nobody works there.
  tree?: { head: string; changes: string[] } | "unread";
  // Whether the pull request misses a commit of the work. Only once it can be ready.
  behind?: boolean | "unread";
  // Why nobody can send the author a message any more. Its last turn can have ended well.
  gone?: string;
  // The agent that the owner asked for the pull request with Open PR, since the last fix.
  opening?: Turn;
  // It has no pull request, so it ends with the last commit on this Mac.
  stays?: true;
  // Only for a task that started from code that was not merged yet, until its branch has
  // the merged code, and only while none of its agents works.
  early?: {
    below: Below | "unread";
    update?: Update | "unread";
    // Only for a pull request on the branch below.
    stack?: StackFacts | "unread";
  };
};

const openPull = ({ pull }: Facts) =>
  pull && pull !== "unread" && pull.state === "OPEN" ? pull : undefined;

const anyway = (facts: Facts) =>
  openPull(facts) || facts.local?.stays
    ? "go on anyway"
    : "open the pull request anyway";

// What the owner can do with findings that stay without an answer.
const anywayNote = (facts: Facts) => `You can ${anyway(facts)}.`;

// The message about the findings could not start.
export const failedNote = (reason: string, facts: Facts) =>
  `${reason} Send again, or ${anyway(facts)}.`;

// The findings that nobody was asked to fix yet.
export function unsentIn({ local = {} }: Run, findings: LocalFinding[]) {
  const sent = new Set((local.sends ?? []).flatMap((s) => s.findings));
  return unansweredIn(findings, local).filter((f) => !sent.has(f.id));
}

const countOf = (list: LocalFinding[]) =>
  list.length === 1 ? "1 finding has" : `${list.length} findings have`;

// Nobody may take what somebody else left there for the work of the author.
function inTheWay(run: Run, facts: Facts, step: StepId): Next | undefined {
  const { tree } = facts.local!;
  const { code } = facts.turns;
  if (code.kind === "working") return wait(step, authorWorks(code));
  if (!tree || tree === "unread") return still(run, step, unreadGit);
  if (tree.changes.length)
    return stop(
      step,
      [
        step === "update"
          ? "The worktree of this work is not ready for the merged code."
          : facts.local!.stays && !run.next.review
            ? "The worktree of this work changed since its last commit."
            : "The worktree of this work changed since the review, so nothing was sent.",
        ...tree.changes,
      ].join(" "),
    );
}

// The commit that the reviewers read. Its author is asked for it once.
function toCommit(run: Run, facts: Facts): Decision {
  const { commit = { kind: "none" as const }, code } = facts.turns;
  const { ready } = facts.local!;
  const step = "commit";
  const isAsked = commit.kind !== "none";
  const turn = isAsked ? commit : code;
  const pull = openPull(facts);
  // With a pull request of the owner, how its agent ended says nothing more.
  const over = hasEnded(turn) ? isAsked || !!pull : !!pull && !isAtWork(turn);
  const at = isAsked || ("step" in run.state && run.state.step === step);
  const held =
    !over && pending(run, at ? step : "code", turn, isAsked ? step : "code");
  if (held) return held;
  if (!isAsked && !pull) return { kind: "start", step };
  if (!ready || ready === "unread")
    return still(
      run,
      step,
      "Ducky cannot check the commit of the agent. It tries again.",
    );
  if (!("reason" in ready)) return { kind: "committed", work: ready };
  return turn.kind === "unsure" && !turn.rested
    ? still(run, step, turn.note)
    : blockedAt(step, turn, wait(step, ready.reason, true));
}

// Whether a reviewer works in the folder of the author, or will once it starts. An unknown
// place counts as that folder. On another computer, both sides have the same prefix.
export function worksInFolder(
  approved: Pick<ApprovedLaunch, "profile" | "prompt">,
  // The launch of the reviewer, and not a later message to it.
  record: Assignment | undefined,
  author: Assignment | undefined,
  { agents, working }: Pick<Catalog, "agents" | "working">,
): boolean {
  const home = author?.workspaceId;
  if (!home) return true;
  if (!record) return canShare(approved);
  if (record.worktreeId === home || record.workspaceId === home) return true;
  const agent = agents.find(
    (a) => a.id === record.agentId || a.launchId === record.requestId,
  );
  return (
    !!agent &&
    (agent.workspace?.id === home ||
      working.some((w) => w.agentId === agent.id && isInside(w.path, home)))
  );
}

// Whether the author can get a message while a reviewer still works or did not start.
export function correctsNow(run: Run, { reviewed, reviews, turns }: Facts) {
  const goesOn = ({ turn }: Review) => turn.kind === "none" || isAtWork(turn);
  return (
    !!run.local?.commit &&
    !(run.late && !reviewed) &&
    reviews.some(goesOn) &&
    !isAtWork(turns.fix) &&
    reviewing(run, reviews.filter(isStarted))?.kind !== "stopped" &&
    !reviews.some((r) => r.inFolder && goesOn(r))
  );
}

// What happens while a reviewer still works, did not start, or failed.
function whileReviewing(run: Run, facts: Facts, held?: Next): Decision {
  const step = "review";
  if (held?.kind === "stopped")
    return isAtWork(facts.turns.fix)
      ? wait(step, `${held.reason} The task stops once the corrections end.`)
      : held;
  if (correctsNow(run, facts)) {
    // Anything else comes again once every reviewer ended.
    const next = toFix(run, facts);
    if (next?.kind === "local" && next.step === "fix")
      return { ...next, during: true };
  }
  return held && facts.reviews.every(isStarted)
    ? held
    : { kind: "local", step };
}

// Every reviewer reads the same commit, and sends what it found once.
function toReview(run: Run, facts: Facts): Decision | undefined {
  const { local, reviewed, reviews } = facts;
  const step = "review";
  if (run.late && !reviewed) {
    const held = beforeLate(run, facts);
    if (held) return held;
    const { ready } = local!;
    if (!ready || ready === "unread") return still(run, step, unreadGit);
    if ("reason" in ready) return wait(step, ready.reason, true);
    // It reads what the others became.
    if (ready.commit !== run.local!.commit)
      return { kind: "committed", work: ready };
  }
  let held = reviewing(run, reviews.filter(isStarted));
  if (!held && reviews.every(isStarted)) return;
  if (held?.kind === "stopped") {
    const first = reviews.find(
      ({ turn }) => turn.kind === "lost" && !turn.hidden,
    );
    if (first?.silent === "done")
      held = { ...held, blocked: step, launch: first.requestId };
  }
  return whileReviewing(run, facts, held);
}

// Every finding needs an answer. Ducky asks for each one once by itself.
function toFix(run: Run, facts: Facts): Decision | undefined {
  const { findings, gone, tree } = facts.local!;
  const { code, fix } = facts.turns;
  const step = "fix";
  const last = run.local!.sends?.at(-1);
  const open = unansweredIn(findings, run.local);
  const missing = open.filter((f) => last?.findings.includes(f.id));
  // The author works again, on what came after its answers.
  const { open: opening, update } = facts.turns;
  const goesOn =
    (opening.kind !== "none" && !openPull(facts)) ||
    (!!update && update.kind !== "none");
  if (last && fix.kind !== "none" && (missing.length || !goesOn)) {
    // Its answers say more than how it ended.
    const works = isAtWork(fix) && (fix.kind !== "unsure" || missing.length);
    const held = works ? pending(run, step, fix) : undefined;
    if (held) return held;
    if (missing.length)
      return blockedAt(
        step,
        fix,
        wait(
          step,
          [
            fix.kind === "lost" && fix.reason,
            `${countOf(missing)} no answer. Send again, or ${anyway(facts)}.`,
          ]
            .filter(Boolean)
            .join(" "),
          true,
        ),
      );
  }
  // Only the owner knows if that changed, so Ducky does not try it at each check.
  if (last?.failed && fix.kind === "none" && missing.length)
    return wait(step, failedNote(last.failed, facts), true);
  const next = last && fix.kind === "none" ? missing : [];
  const send = [...next, ...unsentIn(run, findings)];
  if (!send.length) return;
  const nobody = !run.next.fix
    ? "Nobody fixes them in this project."
    : run.next.fix.bot
      ? undefined
      : (gone ??
        (code.kind === "lost" && !code.hidden ? code.reason : undefined));
  if (nobody)
    return wait(
      step,
      `${countOf(send)} no answer. ${nobody} ${anywayNote(facts)}`,
      true,
    );
  return (
    inTheWay(run, facts, step) ?? {
      ...{ kind: "local", step, findings: send.map((f) => f.id) },
      commit: (tree as { head: string }).head,
    }
  );
}

// The merged code of the tasks that this one started from, before its pull request. Its
// branch says more than how an agent ended.
function toUpdate(run: Run, facts: Facts): Decision | undefined {
  const { early, next } = run;
  if (!early || early.end) return;
  const step = "update";
  const { below, stack, update } = facts.local!.early ?? {};
  const { code, update: last } = facts.turns;
  if (last && isAtWork(last)) {
    // The owner reads its question, because no approved message can answer it.
    const { blocked: _, ...held } = pending(run, step, last) as Waiting;
    return held;
  }
  if (early.stack && isOpening(facts)) return;
  if (!below)
    return code.kind === "working"
      ? wait(step, authorWorks(code))
      : still(run, step);
  if (below === "unread") return still(run, step, noCode);
  const pull = openPull(facts);
  if (below.kind === "open" || (below.kind === "merged" && early.stack))
    return !stack || stack === "unread"
      ? still(run, step, noCode)
      : followStack(run, facts, below, pull, stack);
  if (below.kind !== "merged") return wait(step, below.note);
  if (pull)
    return { kind: "updated", end: endOf(early, below, undefined, pull) };
  if (!update || update === "unread") return still(run, step, unreadGit);
  const held = inTheWay(run, facts, step);
  if (held) return held;
  const { conflicts } = update.next;
  if (update.isDone && update.lastBy !== "fixer")
    return { kind: "updated", end: endOf(early, below, update, undefined) };
  if (update.lastBy && !update.isDone)
    return stop(
      step,
      [
        last?.kind === "lost" && last.reason,
        "The branch of this task does not have the merged code yet. Read the answer of its agent, then choose Resume.",
      ]
        .filter(Boolean)
        .join(" "),
    );
  if (conflicts.length && !update.lastBy && !next.conflicts)
    return stop(step, byHand(early, update.next));
  return {
    ...{ kind: "local", step, commit: update.head, next: update.next },
    by:
      conflicts.length && !update.lastBy && next.update?.fixer
        ? "fixer"
        : "author",
  };
}

// The end of a task that stays on this Mac. Nothing may be left there without a commit.
function toEnd(run: Run, facts: Facts): Decision {
  const step = run.local!.sends?.length ? "fix" : "commit";
  const counts = countFindings(facts.local!.findings);
  return (
    inTheWay(run, facts, step) ?? {
      ...{ kind: "ready", note: secretNote(counts) },
      open: run.next.review ? counts.open : undefined,
      ...(run.local!.sends?.length && { fixed: true as const }),
    }
  );
}

function toOpen(run: Run, facts: Facts): Decision {
  if (facts.local!.stays) return toEnd(run, facts);
  const { behind, findings, opening } = facts.local!;
  const step = "open";
  const pull = openPull(facts);
  if (pull) {
    if (behind === undefined || behind === "unread")
      return still(run, step, noCode);
    if (behind)
      return {
        ...wait(
          step,
          `#${pull.number} does not have the last commits of this work. Push them to its branch, or go on with this one.`,
          true,
        ),
        head: pull.head,
      };
    if (pull.draft)
      return wait(
        step,
        `#${pull.number} is a draft. Mark it ready for review.`,
        true,
      );
    return {
      kind: "ready",
      open: countFindings(findings).open,
      ...(run.local!.sends?.length && { fixed: true as const }),
    };
  }
  // The code service can show it late here too.
  if (
    opening &&
    (isAtWork(opening) || (opening.kind === "done" && !opening.rested))
  )
    return wait(step, "note" in opening ? opening.note : undefined);
  const turn = facts.turns.open;
  if (turn.kind !== "none") {
    const held = pending(run, step, turn);
    if (held) return held;
    // The code service can show a new pull request late.
    return "rested" in turn && turn.rested
      ? blockedAt(
          step,
          turn,
          wait(
            step,
            "The agent opened no pull request. Read its answer.",
            true,
          ),
        )
      : wait(step);
  }
  // Its history would publish it.
  const secret = secretNote(countFindings(findings));
  if (secret) return wait(step, secret, true);
  if (!run.next.open) return wait(step, "Choose Open PR.", true);
  return inTheWay(run, facts, step) ?? { kind: "start", step };
}

// The steps in their order, up to a task that is ready. It only reads its arguments.
export function followLocal(run: Run, facts: Facts): Decision {
  const below = facts.local!.early?.below;
  // Its code cannot come any more, so more work on it can be for nothing.
  if (typeof below === "object" && below.kind === "lost" && "step" in run.state)
    // The owner cannot open it on a branch that nothing merges any more.
    return run.early!.stack && !facts.pull
      ? { kind: "stack", do: "forget" }
      : wait(run.state.step, below.note, true);
  if (!run.local?.commit) return toCommit(run, facts);
  const next = () =>
    toFix(run, facts) ?? toUpdate(run, facts) ?? toOpen(run, facts);
  // The Chief of Staff answers a blocked agent first. A late reviewer reads what follows.
  if (
    run.late &&
    !facts.reviewed &&
    ["looking", "answered", "sent"].includes(openBlock(run)?.state.kind ?? "")
  ) {
    const held = next();
    if ("blocked" in held) return held;
  }
  return toReview(run, facts) ?? next();
}

// Whether a review said something, or got an answer, after this moment.
export const isNewer = (findings: LocalFinding[], since: string) =>
  findings.some((f) =>
    [f.at, f.answer?.at].some((at) => at && Date.parse(at) > Date.parse(since)),
  );

// Only what a reviewer sent says that it reviewed. One that ended without that failed,
// however its turn ended.
export function heard(review: Review, sent: Set<string>): Review {
  const { requestId, turn } = review;
  if (!requestId || turn.kind === "none") return review;
  if (sent.has(requestId))
    return turn.kind === "working"
      ? review
      : { ...review, turn: { kind: "done", rested: true } };
  if (!hasEnded(turn) || isAtWork(turn)) return review;
  return {
    ...review,
    turn: {
      kind: "lost",
      reason: "It ended without a review for Ducky. Read its answer.",
    },
    silent: turn.kind as "done" | "unsure",
  };
}

type Place = {
  disk: Disk;
  git: Git;
  // The checkout of the project.
  root: string;
  // The worktree of the author, and the branch of the work.
  path?: string;
  branch?: string;
};

// What nobody committed there, and a branch that is not the one of the work.
async function readPlace({ branch, disk, git, path, root }: Place) {
  const tree = path && (await git.worktrees(root)).get(path);
  if (!tree || !(await exists(disk, path))) return;
  const files = await git.uncommittedFiles(path);
  return {
    head: tree.head,
    changes: [
      tree.branch !== branch &&
        (tree.branch
          ? `It is on the branch ${tree.branch}.`
          : "It is on no branch."),
      files.length && `It has uncommitted changes in ${listed(files)}.`,
    ].filter((change) => typeof change === "string"),
  };
}

const gone = "The worktree of this work is gone.";

export async function readTree(
  place: Place,
  { early, local, next, resumed }: Run,
  pull: Pull | undefined,
  // The branch has the merged code that it waited for.
  isUpdated?: boolean,
): Promise<LocalFacts["tree"]> {
  try {
    const found = await readPlace(place);
    if (!found)
      return {
        head: "",
        changes: [
          gone,
          next.local?.stays
            ? "Its branch has its commits. Choose Done once you have them."
            : "Open its pull request from its branch.",
        ],
      };
    const { changes, head } = found;
    const { accepted, commit = "", sends = [] } = local ?? {};
    // Who fixes the findings commits there, and so can the owner.
    const moves =
      sends.length > 0 ||
      !!resumed ||
      !!next.local?.stays ||
      !!early?.end ||
      pull?.head === head;
    const fits =
      // A replay gives its commits other IDs, so the update checks the branch itself.
      (!!early && !early.end && (!!early.sends?.length || isUpdated)) ||
      [commit, accepted].includes(head) ||
      (moves && (await place.git.contains(place.root, head, commit)));
    const all = [...changes, ...(fits ? [] : ["It is at another commit."])];
    return {
      head,
      changes: all.length
        ? [...all, "Look at it and undo this, then choose Resume."]
        : [],
    };
  } catch {
    return "unread";
  }
}

// What can be reviewed, from the last answer of the author or from its pull request.
export async function readReady(
  place: Place,
  {
    answer,
    isLate,
    pull,
    stays,
    early,
  }: {
    // The last answer of the author. Only when it was asked for a commit.
    answer?: () => Promise<string | undefined>;
    isLate: boolean;
    pull?: Pull;
    // Its project had no code service when it started, whatever it has now.
    stays?: true;
    // It started from code that was not merged yet.
    early?: Early;
  },
): Promise<LocalFacts["ready"]> {
  const { git, root } = place;
  try {
    const base = stays ? "" : await defaultBranch(git, root);
    if (base === null) return { reason: noDefaultBranch() };
    const ref = "refs/remotes/" + base;
    const name = base.slice("origin/".length);
    const from = async (commit: string): Promise<Work> => ({
      ...{ commit, base: name },
      start: await ownStart(git, root, { commit, base: name, early }),
    });
    const nothing = {
      reason: stays
        ? "The agent committed nothing, or the default branch already has it. Read its answer."
        : "The agent committed nothing. Read its answer.",
    };
    const fromHere = async (commit: string) => {
      const fork = await forkHere(git, root, commit);
      if (!fork) return { reason: noDefaultBranch(false) };
      const { start, base } = fork;
      return fork.beyond ? { commit, start, base } : nothing;
    };
    const fromPull = async () => {
      const head = pull!.head!;
      const isHere = await git.commitAt(root, head).then(
        () => true,
        () => false,
      );
      return isHere
        ? from(head)
        : {
            reason: `This Mac does not have the last commit of #${pull!.number}. Fetch its branch.`,
          };
    };
    const fromTree = async () => {
      const said = isLate ? undefined : readyCommit(await answer!());
      if (!isLate && !said)
        return {
          reason:
            "The agent did not say which commit is ready for review. Read its answer.",
        };
      const tree = await readPlace(place);
      if (!tree) return { reason: gone };
      if (tree.changes.length)
        return {
          reason: [
            "The work is not ready for review.",
            ...tree.changes,
            "Ask its agent to commit it.",
          ].join(" "),
        };
      if (said && tree.head !== said)
        return {
          reason:
            "The last commit of the worktree is not the one that the agent named. Read its answer.",
        };
      if (stays) return fromHere(tree.head);
      // The code below an early start is not its own.
      return tree.head !== early?.start &&
        (await git.beyondRef(root, tree.head, ref))
        ? from(tree.head)
        : nothing;
    };
    if (isLate) return await (pull ? fromPull() : fromTree());
    const found = answer && (await fromTree());
    // The owner can open the pull request before that.
    return found && !("reason" in found) ? found : pull ? fromPull() : found;
  } catch {
    return "unread";
  }
}

// Whether the code service misses the reviewed commit, or one that fixed a finding.
export async function isBehind(
  { git, root }: Place,
  { local }: Run,
  findings: LocalFinding[],
  head: string,
  isPublished: (commit: string) => Promise<boolean>,
): Promise<LocalFacts["behind"]> {
  const commits = new Set([
    local!.commit!,
    ...findings.flatMap((f) =>
      f.answer?.kind === "fixed" ? f.answer.commit : [],
    ),
  ]);
  // The owner looked at it.
  if (head === local!.accepted) return false;
  try {
    for (const commit of commits)
      if (
        !(await git.contains(root, head, commit)) &&
        !(await isPublished(commit))
      )
        return true;
    return false;
  } catch {
    return "unread";
  }
}
