// The pull request of an early task on the branch of the task below it. `followStack` decides,
// and `createStacks` reads and acts. `early.start` stays the only place that says where the
// own commits of the task begin.
import { exists } from "./computers/disk.ts";
import { codeName } from "../services/index.ts";
import { mergeFirst } from "../shared/early.ts";
import { type Early, type Stack } from "../shared/schema/early.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { latestDefault } from "./default-branch.ts";
import {
  type Below,
  byHand,
  commandOf,
  type createEarly,
  type createUpdates,
  rulesTime,
} from "./early-updates.ts";
import {
  type Catalog,
  branchOf,
  defaultBranch,
} from "./orchestrators/index.ts";
import { rooted, type Rooted } from "./located.ts";
import { isInside } from "./own-changes.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import {
  git as unreadGit,
  isAtWork,
  noCode,
  still,
  stop,
  wait,
} from "./turns.ts";
import { type Conflicts } from "./workflows-conflicts.ts";
import { type Pulls } from "./workflows-pulls.ts";
import {
  type Decision,
  type Facts,
  type Next,
  type Pull,
  type Round,
  type StackAction,
} from "./workflows-types.ts";
import { alone, busy } from "./worktrees.ts";

const step = "update";
const mostTries = 3;
// How long the code service gets to update the branch after the merge below.
const updateTime = 120_000;

type Known = Extract<Below, { kind: "open" | "merged" }>;

// What Git and the code service say about the two branches.
export type StackFacts = {
  // The commit of its branch on this Mac, and on the code service.
  here: string;
  there?: string;
  // Whether the branch here has the commit where its own commits began, the one on the code
  // service, and the merges below.
  hasStart: boolean;
  hasThere: boolean;
  hasMerges: boolean;
  // The branch here still has the commit that its reviewers read.
  keeps: boolean;
  // The head below, or the default branch after the merge.
  base: string;
  // Where the default branch and the branch here meet. Only after the merge.
  fork?: string;
  // Its own commits begin here already, and Ducky did not record it.
  onto?: string;
  // One of its own commits is a merge commit.
  merges: boolean;
  // The branch below has every commit that the code service has.
  lowerFits: boolean;
  // The name of the default branch.
  main: string;
  mergedAt?: string;
  // Whether an update removes an approval. Undefined when nobody can tell.
  dismisses?: boolean;
  // Why Ducky cannot update it now, in sentences.
  blocks: string[];
};

const pushedBy = (what: string) =>
  stop(
    step,
    `Somebody else pushed to ${what}. Ducky changed nothing. Bring this commit into the branch on this Mac, then choose Resume.`,
  );

// Whether the solution of a conflict still has to go to the branch of its pull request.
const isUnsent = (stack: Stack | undefined, pull: Pull | undefined) =>
  !!stack?.unsent && !!pull;

const its = (pull?: { number: number }) =>
  pull ? `#${pull.number}` : "the branch of this task";

const isSaved = (stack: Stack | undefined, pull: LowerPull) =>
  stack?.number === pull.number && stack.branch === pull.branch;

type LowerPull = Extract<Below, { kind: "open" }>["pull"];

// Its pull request is about to open, so nothing moves its branch.
export function isOpening({ local, pull, turns }: Facts) {
  if (pull) return false;
  return [local?.opening, turns.open].some(
    (turn) =>
      turn && (isAtWork(turn) || (turn.kind === "done" && !turn.rested)),
  );
}

// What is in the way of an update, in one of the two, in sentences.
export const blocksIn = (
  name: string,
  side: {
    pull?: Pick<Pull, "mine">;
    // An agent works on it.
    works: boolean;
    branch?: string;
    // Its worktree, and how many of its files nobody committed.
    tree?: { branch?: string; changes: number };
    // This Mac has commits that the code service misses.
    isAhead: boolean;
  },
) => {
  const { branch, isAhead, pull, tree, works } = side;
  return [
    pull && !pull.mine && `${name} is not your pull request.`,
    works && `An agent works on ${name}.`,
    tree &&
      tree.changes > 0 &&
      `The worktree of ${name} has uncommitted changes.`,
    tree &&
      branch &&
      tree.branch !== branch &&
      `The worktree of ${name} is on another branch.`,
    isAhead && `${name} has commits that are only on this Mac.`,
  ].filter((sentence) => typeof sentence === "string");
};

// Whether an update removes an approval. Without an answer, it can.
export const removesApproval = (rules: { dismisses?: boolean } | undefined) =>
  rules?.dismisses !== false;

// The first line that fits. Undefined when nothing holds back its pull request.
export function followStack(
  run: Run,
  facts: Pick<Facts, "now" | "turns">,
  below: Known,
  pull: Pull | undefined,
  found: StackFacts,
): Decision | undefined {
  const { conflicts = [], start, stack } = run.early!;
  const { base, blocks, here, main, there } = found;
  const act = (action: StackAction): Decision => ({ kind: "stack", ...action });
  const unsent = isUnsent(stack, pull);
  if (stack?.push) return act({ do: "push" });
  const isMerged = below.kind === "merged";
  // The rest goes on as for a pull request that opens after the merge.
  if (isMerged && !pull) return act({ do: "forget" });
  if (!isMerged && pull && !isSaved(stack, below.pull))
    return act({ do: "found", pull: below.pull });
  const number = isMerged ? stack!.number : below.pull.number;
  const isInMain = pull?.into === main;
  if (isMerged && here === there && found.hasMerges && isInMain)
    return {
      kind: "updated",
      end: {
        ...{ onto: found.fork!, commit: here, conflicts },
        way: found.keeps ? "merge" : "replay",
      },
    };
  if (found.merges)
    return isMerged && !isInMain
      ? act({ do: "base", to: main })
      : wait(
          step,
          `Its branch has a merge commit, and moving its commits could lose a solution in it. Ducky replays and pushes nothing. Make its history linear, or wait for the merge of #${number}, then merge the default branch into it and push.`,
          true,
        );
  if (found.onto) return act({ do: "solved", onto: found.onto, commit: here });
  if (!found.hasStart)
    return stop(
      step,
      `Its branch has neither the code that it started from nor the latest code of #${number}. Ducky changed nothing. Bring one of them back into the branch, then choose Resume.`,
    );
  if (stack && there && there === here && there !== stack.head)
    return act({ do: "seen", commit: there });
  if (isMerged && there && there !== stack!.head && !found.hasThere)
    return act({ do: "adopt", commit: there, head: here });
  if (!isMerged && !found.lowerFits) return pushedBy(`#${number}`);
  if (there && !found.hasThere) return pushedBy(its(pull));

  const replay = (): Decision => {
    const { update } = facts.turns;
    // Its message ended, and the branch says that nothing changed.
    if (update && update.kind !== "none")
      return stop(
        step,
        [
          update.kind === "lost" && update.reason,
          `The branch of this task does not have the latest code of #${number} yet. Read the answer of its agent, then choose Resume.`,
        ]
          .filter(Boolean)
          .join(" "),
      );
    return blocks.length
      ? wait(step, `Ducky updates it later: ${blocks.join(" ")}`)
      : // The solution goes out as it is. A newer commit below is for the next check.
        act({ do: "replay", onto: unsent ? start : base, commit: here });
  };
  const isBehind = start !== base || unsent;
  if (!isMerged) {
    if (!pull)
      return isBehind
        ? replay()
        : isSaved(stack, below.pull)
          ? undefined
          : act({ do: "found", pull: below.pull });
    if (pull.into !== stack!.branch)
      return act({ do: "base", to: stack!.branch });
    if (!stack!.link?.done && !stack!.link?.failed) return act({ do: "link" });
    if (!isBehind) return wait(step, mergeFirst(number));
    if (pull.approved && found.dismisses !== false)
      return wait(
        step,
        `It is behind #${number}. An update now would remove its approval, so Ducky waits for the merge of #${number}. A new approval will probably be needed after it.`,
      );
    return replay();
  }
  if (
    stack!.link?.done &&
    found.mergedAt &&
    facts.now - Date.parse(found.mergedAt) < updateTime
  )
    return wait(
      step,
      `${codeName()} updates its branch after the merge of #${number}.`,
    );
  if (!isInMain) return act({ do: "base", to: main });
  return replay();
}

// The branch says if the code is there. Without it, its agent gets it again. An update that
// was refused gets new tries, and one that somebody else overtook is forgotten.
export function resumeEarly(early: Early): Early {
  const { push } = early.stack ?? {};
  return {
    ...{ ...early, sends: undefined },
    ...(push && {
      stack: {
        ...early.stack!,
        push: push.tries >= mostTries ? { ...push, tries: 0 } : undefined,
      },
    }),
  };
}

export function createStacks(
  services: Services,
  stores: Stores,
  { branchesFor }: Pick<Pulls, "branchesFor">,
  { isMended }: Pick<Conflicts, "isMended">,
  { lastSent }: Pick<ReturnType<typeof createEarly>, "lastSent">,
  updates: ReturnType<typeof createUpdates>,
) {
  const { disk, git } = services;
  const { branches, projects, workflows } = stores;
  const projectOf = ({ id, projectId }: Run) =>
    rooted(
      projects,
      projects.list().find((p) => p.id === projectId)!,
      id,
    );
  const earlyOf = (id: string) => workflows.run(id)!.early!;
  const note = (id: string, change: Partial<Stack>) => {
    const early = earlyOf(id);
    workflows.change(id, {
      early: { ...early, stack: { ...early.stack!, ...change } },
    });
  };
  // Its name on the code service.
  const nameOf = (id: string, local: string) =>
    branches.of(id)?.remote ?? local;
  const tipOf = (root: string, branch: string) =>
    git.commitAt(root, "refs/heads/" + branch);

  // A commit of the code service can be missing on this Mac.
  async function hasFrom(
    root: string,
    remote: string,
    commit: string,
    head: string,
  ) {
    if (await git.contains(root, head, commit)) return true;
    await fetch(root, remote);
    return isInside(git, root, commit, head);
  }
  const fetch = (root: string, remote: string) =>
    alone("fetch " + root, () => git.fetchBranch(root, remote));

  // An old answer can only hold back an update for too long. Without such a rule, the update
  // goes out at once, so that answer is never kept.
  const held = new Map<string, number>();
  async function dismissesIn(repository: string, branch: string) {
    const key = JSON.stringify([repository, branch]);
    if (Date.now() < (held.get(key) ?? 0)) return true;
    const rules = await services
      .stacksOf(repository)
      ?.rules(repository, branch);
    if (!removesApproval(rules)) return false;
    held.set(key, Date.now() + rulesTime * 1000);
    return true;
  }

  // What is in the way of an update, in one of the two.
  async function blocksOf(
    { id, root }: { id: string; root: string },
    catalog: Catalog,
    name: string,
    branch: string | undefined,
    // Whether this Mac has commits that the code service misses.
    isAhead: boolean,
    pull?: Pull,
  ) {
    const path = projects.assignment(id)?.workspaceId;
    const works =
      !!path &&
      busy(
        ...([catalog, path] as const),
        ...([projects.allAssignments(), projects.publications()] as const),
      );
    const tree =
      path && (await exists(disk, path))
        ? (await git.worktrees(root)).get(path)
        : undefined;
    return blocksIn(name, {
      ...{ pull, branch, isAhead },
      works: works || (!!pull && isMended(pull, catalog)),
      tree: tree && {
        branch: tree.branch,
        changes: (await git.uncommittedFiles(path!)).length,
      },
    });
  }

  // Only once no agent of the task works.
  async function readStack(
    run: Run,
    below: Known,
    pull: Pull | undefined,
    branch: string,
    catalog: Catalog,
  ): Promise<StackFacts | "unread"> {
    const { early, id, local } = run;
    const { start, stack } = early!;
    const project = projectOf(run);
    const { repository, root } = project;
    try {
      const main = await defaultBranch(git, root);
      if (!main) return "unread";
      const [origin, here] = await Promise.all([
        git.remoteBranches(root),
        tipOf(root, branch),
      ]);
      const remote = nameOf(id, branch);
      const there = origin.get(remote);
      const isOpen = below.kind === "open";
      const base = isOpen ? origin.get(below.pull.branch) : below.main;
      if (!base) return "unread";
      const inHere = (commit: string) => isInside(git, root, commit, here);

      let lowerFits = true;
      const blocks: string[] = [];
      if (isOpen) {
        const { launch, pull: lower } = below;
        const lowerRun = workflows.run(launch);
        const names = lowerRun ? await branchesFor(lowerRun, root) : [];
        const lowerHere =
          names.length === 1
            ? await tipOf(root, names[0]).catch(() => undefined)
            : undefined;
        lowerFits =
          !lowerHere || (await hasFrom(root, lower.branch, base, lowerHere));
        blocks.push(
          ...(await blocksOf(
            ...([{ id: launch, root }, catalog] as const),
            ...([`#${lower.number}`, lowerHere && names[0]] as const),
            ...([!!lowerHere && lowerHere !== base, lower] as const),
          )),
        );
      }
      // Its commit is needed even without a branch here.
      if (isOpen && !(await git.contains(root, base, base)))
        await fetch(root, below.pull.branch);
      const unsent = isUnsent(stack, pull);
      const hasThere =
        !there ||
        (unsent && there === stack!.head) ||
        (await hasFrom(root, remote, there, here));
      blocks.push(
        ...(await blocksOf(
          ...([{ id, root }, catalog] as const),
          ...([pull ? `#${pull.number}` : "This task", branch] as const),
          ...([!!there && here !== there && !unsent, pull] as const),
        )),
      );

      const [hasStart, keeps] = await Promise.all([
        inHere(start),
        inHere(local!.commit!),
      ]);
      const hasMerges =
        !isOpen &&
        (await Promise.all(below.commits.map(inHere))).every(Boolean);
      const fork = isOpen
        ? undefined
        : await git.mergeBase(root, below.main, here);
      // An agent can have used an older head below.
      const sent = lastSent(run)?.onto;
      const news = isOpen ? [base, ...(sent ? [sent] : [])] : [];
      let onto = hasMerges ? fork : undefined;
      for (const commit of news)
        if (!onto && (await inHere(commit))) onto = commit;
      // The start already has it when the branch below lost commits, or when the task also
      // started from a later default branch.
      if (onto && (await isInside(git, root, onto, start))) onto = undefined;
      const merges = await git.hasMerges(
        ...([root, onto ?? (hasStart ? start : base), here] as const),
      );

      const isBehind = isOpen && (start !== base || unsent);
      const dismisses =
        isBehind && pull?.approved && stack?.link?.done
          ? await dismissesIn(repository, branchOf(main))
          : undefined;
      const now = new Date().toISOString();
      const mergedAt = isOpen ? undefined : (stack?.mergedAt ?? now);
      if (stack) {
        const { approvalLost } = stack;
        const next: Partial<Stack> = {
          mergedAt,
          behind: isBehind || undefined,
          // The push can have removed it already, and its end is not saved yet.
          approved: (stack.push ? stack.approved : pull?.approved) || undefined,
          // The code service can remove an approval a moment after the push.
          approvalLost:
            pull?.approved &&
            approvalLost &&
            Date.now() - Date.parse(approvalLost) > updateTime
              ? undefined
              : approvalLost,
        };
        if (
          (Object.keys(next) as (keyof Stack)[]).some(
            (key) => next[key] !== stack[key],
          )
        )
          note(id, next);
      }
      return {
        ...{ here, there, base, fork, onto, main: branchOf(main) },
        ...{ hasMerges, hasStart, hasThere, keeps, lowerFits, merges },
        ...{ mergedAt, dismisses, blocks },
      };
    } catch {
      return "unread";
    }
  }

  // The worktree goes to the new commit, or somebody else brought it there. Says why it
  // cannot.
  async function moveTree(
    { id }: Run,
    root: string,
    branch: string,
    { from, to }: { from: string; to: string },
  ): Promise<Next | undefined> {
    const here = await tipOf(root, branch);
    if (await isInside(git, root, to, here)) return;
    const path = projects.assignment(id)?.workspaceId;
    const tree =
      path && (await exists(disk, path))
        ? (await git.worktrees(root)).get(path)
        : undefined;
    const why = !tree
      ? `the worktree of this task is gone. Run \`git branch -f ${branch} ${to}\` in the project`
      : tree.branch !== branch
        ? `the worktree of this task is on another branch. Go back to ${branch}`
        : tree.head !== from
          ? `the worktree of this task has new commits. Run \`${commandOf({ start: from }, { onto: to, way: "replay" })}\` there`
          : (await git.uncommittedFiles(path!)).length
            ? "the worktree of this task has uncommitted changes. Undo or stash them"
            : undefined;
    if (why)
      return wait(
        step,
        `The update of this branch is ready, but ${why}. Then Ducky goes on by itself.`,
        true,
      );
    await git.moveTo(path!, to);
  }

  // Sends the saved update once, however often it is asked. The branch on the code service
  // says what became of the last try.
  async function push(
    { facts, run }: Round,
    { id, root, branch }: { id: string; root: string; branch: string },
  ): Promise<Next | "again"> {
    const { stack } = earlyOf(id);
    const { from, onto, refused, to, tries } = stack!.push!;
    const remote = nameOf(id, branch);
    const at = async () => (await git.remoteBranches(root)).get(remote);
    const there = await at();
    if (there !== to) {
      if (there !== from) return pushedBy(its(run.pull));
      if (tries >= mostTries)
        return stop(
          step,
          `${codeName()} refused the update of this branch.${refused ? ` It says: ${refused}.` : ""} Correct this, then choose Resume.`,
        );
      // The owner can have stopped it meanwhile.
      if (workflows.run(id)!.dismissed) return "again";
      const known = stack!.push!;
      note(id, { push: { ...known, tries: tries + 1, refused: undefined } });
      try {
        await git.pushOver(root, { branch: remote, from, to, onto });
      } catch (error) {
        // The answer can be lost after a push that worked.
        if ((await at()) !== to) {
          const refused = reasonOf(error);
          note(id, { push: { ...known, tries: tries + 1, refused } });
          return wait(step, "Ducky tries to update its branch again.");
        }
      }
    }
    const held = await moveTree(run, root, branch, { from, to });
    if (held) return held;
    const early = earlyOf(id);
    const pull = facts.pull as Pull | undefined;
    const lost = pull?.approved || early.stack!.approved;
    await updates.moveRecords(
      run,
      { onto, commit: to },
      {
        stack: {
          ...early.stack!,
          ...{ head: to, push: undefined, unsent: undefined },
          // The next check says it again if the one below moved meanwhile.
          behind: undefined,
          ...(lost && { approvalLost: new Date().toISOString() }),
        },
      },
    );
    await git.dropPush(root, id).catch(() => {});
    return "again";
  }

  // Written before the push, so that a crash or another check cannot push something else.
  async function save(
    id: string,
    root: string,
    push: Pick<NonNullable<Stack["push"]>, "from" | "to" | "onto">,
  ) {
    await git.keepPush(root, id, push.to);
    note(id, {
      push: { ...push, at: new Date().toISOString(), tries: 0 },
    });
  }

  async function act(
    round: Round,
    action: Extract<Decision, { kind: "stack" }>,
  ): Promise<Next | "again" | undefined> {
    const { facts, run } = round;
    const { id } = run;
    const project = projectOf(run);
    const { repository, root } = project;
    const branch = facts.branch!;
    const pull = facts.pull as Pull | undefined;
    const early = earlyOf(id);
    const { stack } = early;
    const place = { id, root, branch };
    const group = services.stacksOf(repository);
    try {
      switch (action.do) {
        case "found": {
          const { branch, number, url } = action.pull;
          workflows.change(id, {
            early: {
              ...early,
              stack: { ...stack, number, url, branch, link: undefined },
            },
          });
          return "again";
        }
        case "forget":
          workflows.change(id, { early: { ...early, stack: undefined } });
          return "again";
        case "seen":
          note(id, { head: action.commit, unsent: undefined });
          return "again";
        case "push":
          return await push(round, place);
        case "solved": {
          const { commit, onto } = action;
          await updates.moveRecords(
            ...([run, { onto, commit }] as const),
            pull
              ? {
                  stack: {
                    ...stack!,
                    head: stack!.head ?? pull.head!,
                    unsent: true,
                  },
                }
              : {},
          );
          return "again";
        }
        case "replay": {
          const { commit: head, onto } = action;
          const found = await alone("start " + project.sourceId, () =>
            git.replayOnto(root, { start: early.start, head, onto }),
          );
          if ("conflicts" in found) {
            const next = { onto, way: "replay" as const, ...found };
            const below = facts.local?.early?.below as Known;
            const lower = below.kind === "open" ? below.pull.number : undefined;
            workflows.change(id, {
              early: {
                ...early,
                conflicts: [
                  ...new Set([...(early.conflicts ?? []), ...found.conflicts]),
                ],
              },
            });
            if (!run.next.conflicts)
              return stop(
                step,
                byHand(
                  early,
                  next,
                  lower ? `The code of #${lower}` : undefined,
                ),
              );
            await updates.sendUpdate(
              round,
              {
                ...{ kind: "local", step, commit: head, next },
                by: run.next.update?.fixer ? "fixer" : "author",
              },
              lower,
            );
            return;
          }
          const { commit } = found;
          if (pull) {
            await save(id, root, {
              // What the code service has, when the solution of a conflict is new there.
              from: isUnsent(stack, pull) ? stack!.head! : head,
              ...{ to: commit, onto },
            });
            return await push(round, place);
          }
          const held = await moveTree(run, root, branch, {
            ...{ from: head, to: commit },
          });
          if (held) return held;
          await updates.moveRecords(run, { onto, commit }, {});
          return "again";
        }
        case "adopt": {
          const { commit: there, head } = action;
          const remote = nameOf(id, branch);
          await fetch(root, remote);
          const latest = await latestDefault(git, project);
          if ("reason" in latest) return wait(step, latest.reason);
          const main = await defaultBranch(git, root);
          const onto = await git.mergeBase(
            ...([root, "refs/remotes/" + main, there] as const),
          );
          const same = await isSame(project, {
            ...{ start: early.start, head, onto, there },
          });
          if (!same) return pushedBy(its(pull));
          await save(id, root, { from: head, to: there, onto });
          return await push(round, place);
        }
        case "link": {
          const link = { tries: (stack!.link?.tries ?? 0) + 1 };
          try {
            const { number: above } = pull!;
            const { number: lower } = stack!;
            const list = (await group!.of(repository, lower)).map(
              (p) => p.number,
            );
            const isThere =
              list.includes(lower) &&
              list.indexOf(above) === list.indexOf(lower) + 1;
            if (!isThere) {
              note(id, { link });
              await group!.link(repository, lower, above);
            }
            note(id, { link: { ...link, done: true } });
            return "again";
          } catch (error) {
            const isOver = link.tries >= mostTries || group!.isRefused(error);
            note(id, {
              link: {
                ...link,
                ...(isOver && {
                  failed: `${codeName()} did not put them in one stack.`,
                }),
              },
            });
            return isOver ? "again" : wait(step, mergeFirst(stack!.number));
          }
        }
        case "base":
          await group!.setBase(repository, pull!.number, action.to);
          return wait(step, "Its pull request goes to another branch now.");
      }
    } catch {
      const isGit = !["base", "link"].includes(action.do);
      return still(run, step, isGit ? unreadGit : noCode);
    }
  }

  // Whether the commits that the code service made are those of this task and nothing else.
  async function isSame(
    { root, sourceId }: Rooted,
    {
      head,
      onto,
      start,
      there,
    }: { start: string; head: string; onto: string; there: string },
  ) {
    const ours = await alone("start " + sourceId, () =>
      git.replayOnto(root, { start, head, onto }),
    );
    if ("conflicts" in ours) return false;
    if (await git.hasMerges(root, onto, there)) return false;
    const read = async (commit: string) => [
      await git.treeOf(root, commit),
      ...(await git.marksOf(root, onto, commit)).map((m) => m.mark),
    ];
    const [one, two] = [await read(ours.commit), await read(there)];
    return JSON.stringify(one) === JSON.stringify(two);
  }

  return { act, readStack };
}

export type StackEngine = ReturnType<typeof createStacks>;

// Only the short reason that Git puts in parentheses at the end of the line of the branch.
const reasonOf = (error: unknown) => {
  const { stderr } = error as { stderr?: unknown };
  return typeof stderr === "string"
    ? /^ ! \[[^\]]*\].*\(([^()]{1,80})\)$/m.exec(stderr)?.[1]
    : undefined;
};
