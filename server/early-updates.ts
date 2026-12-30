// What a task that started early waits for, and how its branch gets the merged code.
import { randomUUID } from "node:crypto";
import { fillUpdate, updateCommand } from "../shared/early.ts";
import {
  type Early,
  type EarlySend,
  type EarlyWay,
} from "../shared/schema/early.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { latestDefault } from "./default-branch.ts";
import { type Git } from "./git.ts";
import { branchOf, defaultBranch } from "./orchestrators/index.ts";
import { isInside } from "./own-changes.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { git as unreadGit, still, wait } from "./turns.ts";
import { type Pulls } from "./workflows-pulls.ts";
import { type Starts } from "./workflows-starts.ts";
import { queueAt } from "./workflows-states.ts";
import { type Decision, type Pull, type Round } from "./workflows-types.ts";

type From = Early["from"][number];

// What became of the steps that a task started from. `commits` are their merges, and `main`
// is the latest commit of the default branch on this Mac.
export type Below =
  | { kind: "waits" | "lost"; note: string }
  | { kind: "merged"; commits: string[]; main: string };

// How its branch and the merged code fit together, once all of them are merged.
export type Update = {
  head: string;
  // The branch has the merged code.
  isDone: boolean;
  // Where it meets the default branch then.
  reached?: string;
  // Every file that had a conflict since the merges, also one that is solved now.
  hadConflict: string[];
  // What the next message says, and who got the last one that started.
  next: Pick<EarlySend, "onto" | "way" | "conflicts">;
  lastBy?: EarlySend["by"];
};

type End = Omit<NonNullable<Early["end"]>, "at">;

const both = (titles: string[]) =>
  [titles.slice(0, -1).join(", "), ...titles.slice(-1)]
    .filter(Boolean)
    .join(" and ");

const named = (from: From[]) => both(from.map((f) => `“${f.title}”`));

export const commandOf = (
  { start }: Pick<Early, "start">,
  next: Pick<EarlySend, "onto" | "way">,
) => updateCommand(next, start);

// A message that never started changed nothing.
const startedOf = (
  { sends = [] }: Early,
  { assignment }: Pick<Stores["projects"], "assignment">,
) => sends.filter((s) => assignment(s.requestId));

export function createEarly(
  services: Services,
  stores: Stores,
  { branchesFor, readPull }: Pick<Pulls, "branchesFor" | "readPull">,
) {
  const { git } = services;
  const { projects, roadmaps, workflows } = stores;
  // The merges of the earlier steps, by their launch. One that has its commit never changes.
  const merges = new Map<string, string>();

  const isLeft = (id: string) =>
    roadmaps
      .list()
      .some((r) =>
        r.steps.some(
          (s) => s.launch.requestId === id && s.state.kind === "left",
        ),
      );

  // Its merge, `undefined` while it can still come, or why it cannot come any more.
  async function mergeOf(
    { id }: From,
    { repository, sourceId }: DuckyProject,
    main: string,
  ): Promise<{ commit: string } | { reason: string } | undefined> {
    const known = merges.get(id);
    if (known) return { commit: known };
    const run = workflows.run(id);
    const names = run ? await branchesFor(run, sourceId) : [];
    const pull =
      run &&
      (await readPull(
        ...([run, repository] as const),
        names.length === 1 ? names[0] : undefined,
      ));
    if (pull?.state === "MERGED") {
      const { base, commit } = await services.readMerge(
        repository,
        pull.number,
      );
      if (base !== branchOf(main))
        return {
          reason: `#${pull.number} was merged into ${base}, which is not the default branch`,
        };
      if (!commit) return;
      merges.set(id, commit);
      return { commit };
    }
    if (pull?.state === "CLOSED")
      return { reason: `#${pull.number} was closed without a merge` };
    if (isLeft(id)) return { reason: "you left it out of its plan" };
    if (!pull && (!run || run.dismissed))
      return { reason: "it was stopped without a pull request" };
  }

  // Also when this Mac does not have one of these commits at all.
  const misses = async (sourceId: string, main: string, commits: string[]) => {
    for (const commit of commits)
      if (!(await git.contains(sourceId, main, commit))) return true;
    return false;
  };

  const hasAll = async (sourceId: string, head: string, commits: string[]) => {
    for (const commit of commits)
      if (!(await isInside(git, sourceId, commit, head))) return false;
    return true;
  };

  async function readEarlier(
    { from }: Early,
    project: DuckyProject,
  ): Promise<Below | "unread"> {
    const { sourceId } = project;
    try {
      const main = await defaultBranch(git, sourceId);
      if (!main) return "unread";
      const found = await Promise.all(
        from.map((entry) => mergeOf(entry, project, main)),
      );
      const commits: string[] = [];
      const waiting: From[] = [];
      for (const [i, entry] of from.entries()) {
        const merge = found[i];
        if (!merge) waiting.push(entry);
        else if ("commit" in merge) commits.push(merge.commit);
        else
          return {
            kind: "lost",
            note: `This task contains the code of “${entry.title}” (${entry.commit.slice(0, 8)}), which is not on the default branch: ${merge.reason}. Its work is kept. Merge that pull request, or stop this task.`,
          };
      }
      if (waiting.length)
        return {
          kind: "waits",
          note: `Its code is ready. It waits for the merge of ${named(waiting)}.`,
        };
      const ref = "refs/remotes/" + main;
      if (await misses(sourceId, ref, commits)) {
        const latest = await latestDefault(git, project);
        if ("reason" in latest) return { kind: "waits", note: latest.reason };
        if (await misses(sourceId, ref, commits))
          return {
            kind: "waits",
            note: `Its code is ready. This Mac does not have the merge of ${named(from)} yet.`,
          };
      }
      return {
        kind: "merged",
        commits,
        main: await git.commitAt(sourceId, ref),
      };
    } catch {
      return "unread";
    }
  }

  // Only `sends` says how it was updated. Without one, somebody can have done it by hand.
  async function wayOf(
    sourceId: string,
    { from, start }: Early,
    main: string,
    head: string,
  ): Promise<EarlyWay> {
    if (!(await isInside(git, sourceId, start, head))) return "replay";
    if (
      await hasAll(
        sourceId,
        main,
        from.map((f) => f.commit),
      )
    )
      return "merge";
    return (await git.hasMerges(sourceId, start, head)) ? "merge" : "replay";
  }

  async function readUpdate(
    { early, local }: Run,
    { commits, main }: Extract<Below, { kind: "merged" }>,
    { sourceId }: DuckyProject,
    branch: string,
  ): Promise<Update | "unread"> {
    try {
      const sends = startedOf(early!, projects);
      const [first] = sends;
      const head = await git.commitAt(sourceId, "refs/heads/" + branch);
      const way = first?.way ?? (await wayOf(sourceId, early!, main, head));
      const { start } = early!;
      const isDone =
        !(await isInside(git, sourceId, head, main)) &&
        (await hasAll(sourceId, head, commits)) &&
        (way === "replay"
          ? !(await isInside(git, sourceId, start, head))
          : await isInside(git, sourceId, first?.head ?? local!.commit!, head));
      const conflicts =
        first?.conflicts ??
        (isDone
          ? []
          : (
              await git.tryJoin(
                ...([sourceId, main, head] as const),
                way === "replay" ? start : undefined,
              )
            ).paths);
      return {
        ...{ head, isDone, lastBy: sends.at(-1)?.by },
        // Before that, Git can have several, and none of them says something.
        reached: isDone ? await git.mergeBase(sourceId, main, head) : undefined,
        hadConflict: [...new Set([...(early!.conflicts ?? []), ...conflicts])],
        next: { onto: first?.onto ?? main, way, conflicts },
      };
    } catch {
      return "unread";
    }
  }

  // The last message about it that started.
  const lastSent = ({ early }: Run) =>
    early && startedOf(early, projects).at(-1);

  return { lastSent, readEarlier, readUpdate };
}

export type EarlyReader = ReturnType<typeof createEarly>;

// The commits that Ducky keeps about a run, and the ones that took their place.
async function movedIn(
  git: Git,
  sourceId: string,
  kept: Set<string>,
  { commit: head, onto }: Pick<End, "commit" | "onto">,
) {
  const marks = await git.marksOf(sourceId, onto, head);
  const now = new Set(marks.map((m) => m.id));
  const moved = new Map<string, string>();
  for (const old of kept) {
    // From a finish that a crash cut.
    if (now.has(old)) continue;
    const mark = await git.markOf(sourceId, old).catch(() => undefined);
    moved.set(old, marks.findLast((m) => m.mark === mark)?.id ?? head);
  }
  return moved;
}

export function createUpdates(
  { git }: Pick<Services, "git">,
  { local, projects, workflows }: Stores,
  { startLocal }: Pick<Starts, "startLocal">,
) {
  const sourceOf = ({ projectId }: Run) =>
    projects.list().find((p) => p.id === projectId)!.sourceId;

  const filesIn = async (sourceId: string, from: string, to: string) =>
    (await git.statusSince(sourceId, from, to)).map((f) => f.path);

  // Written before the start, so that a crash or another check cannot ask twice.
  async function sendUpdate(
    round: Round,
    { by, commit, next }: Extract<Decision, { step: "update" }>,
  ) {
    const { catalog, change, checkedAt, facts, now, run } = round;
    const early = workflows.run(run.id)!.early!;
    const started = startedOf(early, projects);
    const sourceId = sourceOf(run);
    // What the first one said about both sides stays true after a fix of its conflicts.
    const sides = started[0] ?? { ...next, head: commit };
    let files: string[];
    try {
      const [merged, own] = await Promise.all([
        filesIn(sourceId, early.start, sides.onto),
        filesIn(sourceId, early.start, sides.head),
      ]);
      files = own.filter((path) => merged.includes(path));
    } catch {
      return change(still(run, "update", unreadGit));
    }
    const sent = {
      ...{ requestId: early.sends?.at(started.length)?.requestId, at: now, by },
      ...{ ...next, head: sides.head },
    };
    const record = { ...sent, requestId: sent.requestId ?? randomUUID() };
    change({ ...wait("update"), queue: queueAt(run, "update") });
    workflows.change(run.id, {
      early: { ...early, sends: [...started, record] },
    });
    round.run = workflows.run(run.id)!;
    const reached = await startLocal(
      round.run,
      { step: "update", commit },
      { ...run.next.update![by]!, requestId: record.requestId },
      ...([facts.branch!, catalog, checkedAt] as const),
      (prompt) =>
        fillUpdate(prompt, {
          ...{ files, send: next, start: early.start },
          solved: started.length > 0,
        }),
    );
    change(
      reached.kind === "stopped"
        ? {
            ...reached,
            reason: `${reached.reason} You can also run \`${commandOf(early, next)}\` in its worktree, then choose Resume.`,
          }
        : reached,
    );
  }

  // Every record gets a commit of the branch before the run says that it is done, so the
  // next check can do all of it again after a crash. False when Git did not answer.
  async function finish({ id }: Run, end: End) {
    const run = workflows.run(id)!;
    const sourceId = sourceOf(run);
    const { local: work = {} } = run;
    let moved = new Map<string, string>();
    if (end.way === "replay") {
      const { accepted, commit, sends = [] } = work;
      const kept = [
        ...[commit, accepted, ...sends.map((s) => s.commit)],
        ...local
          .findings(id)
          .flatMap((f) => [
            f.commit,
            f.answer?.kind === "fixed" ? f.answer.commit : undefined,
          ]),
        ...[...local.reviews(id), ...local.reports(id)].map((r) => r.commit),
      ].filter((c) => c !== undefined);
      try {
        moved = await movedIn(git, sourceId, new Set(kept), end);
      } catch {
        return false;
      }
      local.moveCommits(id, moved);
    }
    const now = (commit: string) => moved.get(commit) ?? commit;
    workflows.change(id, {
      early: { ...run.early!, end: { ...end, at: new Date().toISOString() } },
      ...(end.way === "replay" && {
        local: {
          ...{ ...work, start: end.onto, commit: now(work.commit!) },
          accepted: work.accepted && now(work.accepted),
          sends: work.sends?.map((s) => ({ ...s, commit: now(s.commit) })),
        },
      }),
    });
    await git.dropCommit(sourceId, id).catch(() => {});
    return true;
  }
  return { finish, sendUpdate };
}

// The pull request that the owner opened gets the merged code from who fixes its conflicts.
export const endOf = (
  { conflicts = [] }: Early,
  { main }: Extract<Below, { kind: "merged" }>,
  update: Update | undefined,
  pull: Pull | undefined,
): End =>
  pull
    ? { onto: main, commit: pull.head!, way: "pull", conflicts }
    : {
        ...{ onto: update!.reached!, commit: update!.head },
        ...{ way: update!.next.way, conflicts: update!.hadConflict },
      };
