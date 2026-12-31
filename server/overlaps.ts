import { type Disk } from "./computers/disk.ts";
import { codeName } from "../services/index.ts";
import { join } from "node:path";
import {
  assignedTaskIds,
  isPullOf,
  isTaskOf,
  prAgents,
  pullTaskIds,
  repositoryOf,
} from "../shared/links.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type EarlyStart } from "../shared/schema/early.ts";
import { type Overlap, type Overlaps } from "../shared/schema/overlaps.ts";
import {
  type DuckyProject,
  type LinkedProject,
} from "../shared/schema/projects.ts";
import { type Snapshot as Shown } from "../shared/schema/snapshot.ts";
import { stacks } from "../shared/stacks.ts";
import { type Git, type Worktrees } from "./git.ts";
import { type Catalog, branchOf } from "./orchestrators/index.ts";
import { isRemoved, lastIn } from "./progress.ts";
import { onlyReads } from "./publish.ts";
import {
  openTrials,
  UnfinishedMerge,
  type Snapshot,
  type Trials,
  type Work,
} from "./trials.ts";

const minute = 60_000;

// While an agent works, its worktree changes all the time.
const workingPause = 5 * minute;

const taskLimit = 20;

const storeAge = 24 * 60 * minute;

interface Tree {
  path: string;
  head: string;
  running: boolean;
  // Changes when an agent there works or stops.
  activity: string;
}

// The work of one task: a pull request, or a branch without one.
interface Side {
  item: string;
  taskIds: string[];
  branch: string;
  base: string;
  pull: boolean;
  // The last commit that the service of the code has.
  published?: string;
  baseCommit?: string;
  // The pull requests of one stack have the same number.
  stack?: number;
  tree?: Tree;
  updated: number;
  // It has code of other tasks that is not merged yet.
  early?: EarlyStart;
}

interface Base {
  name: string;
  // The commit of origin on this Mac.
  tip?: string;
  // The commits that the code service gave with the pull requests.
  commits: string[];
}

interface Pair {
  key: string;
  sides: [Side, Side];
  base: Base;
}

interface Plan {
  project: LinkedProject;
  pairs: Pair[];
  // How many tasks are not compared.
  leftOut: number;
}

// What a worktree had when Ducky last read it.
interface Read {
  at: number;
  // What makes a new read due at once.
  state: string;
  running: boolean;
  head: string;
  found: Snapshot | { problem: string };
}

interface Compared {
  // What was compared, to tell when it is not true any more.
  seen: string;
  at: string;
  local: boolean[];
  // Absent when the two merge, or when one of them changed nothing.
  result?: Overlap["result"];
}

type Prepared = { work: Work; local: boolean } | { problem: string };

const time = (date?: string) => Date.parse(date ?? "") || 0;

// The agents that can write in a worktree for a task of this project.
export const writersIn = (project: LinkedProject, data: Shown) =>
  data.agents.filter(
    (a) =>
      a.checkout &&
      !onlyReads(a, data.assignments ?? []) &&
      assignedTaskIds(a, data).some((id) => isTaskOf(project, id, data)),
  );

function sidesOf(
  project: LinkedProject,
  data: Shown,
  isOver: (agent: Agent) => boolean,
) {
  const repository = project.repository.toLowerCase();
  const onPull = prAgents(data);
  const groups = new Map(
    stacks(data.prs).flatMap((prs, i) => prs.map((pr) => [pr.url, i] as const)),
  );
  const open = data.prs.filter((pr) => repositoryOf(pr.url) === repository);
  const pulls = open.flatMap((pr) => {
    const agents = onPull.get(pr.url) ?? [];
    const taskIds = pullTaskIds(pr, agents, data);
    return pr.mine && isPullOf(project, pr, taskIds, data)
      ? [{ pr, taskIds, stack: groups.get(pr.url), agents }]
      : [];
  });
  const assignments = data.assignments ?? [];
  const writers = writersIn(project, data);
  return {
    // Less than two need no question to Git.
    most: pulls.length + new Set(writers.map((a) => a.checkout)).size,
    in(trees: Worktrees, main?: string): Side[] {
      const treeAt = (path: string): Tree => {
        const agents = data.agents.filter((a) => a.checkout === path);
        return {
          path,
          head: trees.get(path)!.head,
          running: agents.some((a) => a.status === "running"),
          activity: agents
            .map((a) => [a.id, a.status, a.updatedAt].join(" "))
            .sort()
            .join("\n"),
        };
      };
      const own = pulls.flatMap(({ pr, taskIds, stack, agents }): Side[] => {
        const base = pr.baseRefName ?? main;
        if (!base) return [];
        const path =
          pr.isCrossRepository === false &&
          [...trees].find(([, tree]) => tree.branch === pr.branch)?.[0];
        return [
          {
            ...{ item: pr.url, taskIds, branch: pr.branch, base, stack },
            pull: true,
            published: pr.headRefOid,
            baseCommit: pr.baseRefOid,
            tree: path ? treeAt(path) : undefined,
            updated: Math.max(
              ...[pr, ...agents].map(({ updatedAt }) => time(updatedAt)),
            ),
          },
        ];
      });
      const branches = [...trees].flatMap(([path, tree]): Side[] => {
        const { branch } = tree;
        const there = writers.filter((a) => a.checkout === path);
        const last = lastIn(there, assignments);
        if (!main || !last || !branch || branch === main) return [];
        // The main checkout changes branch from one task to the next.
        const agents = tree.main ? [last] : there;
        const isOpen =
          agents.some((a) => a.branch === branch && a.branchPRs?.length) ||
          open.some((p) => p.branch === branch && !p.isCrossRepository);
        if (isOpen || isOver(last)) return [];
        return [
          {
            ...{ item: last.id, branch, base: main, pull: false },
            taskIds: [
              ...new Set(agents.flatMap((a) => assignedTaskIds(a, data))),
            ],
            tree: treeAt(path),
            updated: Math.max(...agents.map((a) => time(a.updatedAt))),
          },
        ];
      });
      return [...own, ...branches];
    },
  };
}

// The work of the tasks that changed last, and how many other tasks there are.
function mostRecent(sides: Side[]) {
  const updated = new Map<string, number>();
  const taskOf = (side: Side) => side.taskIds[0] ?? side.item;
  for (const side of sides)
    updated.set(
      taskOf(side),
      Math.max(side.updated, updated.get(taskOf(side)) ?? 0),
    );
  const kept = new Set(
    [...updated]
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .slice(0, taskLimit)
      .map(([task]) => task),
  );
  return {
    recent: sides.filter((side) => kept.has(taskOf(side))),
    leftOut: updated.size - kept.size,
  };
}

// Whether a task started from the code of the other one, which it then has.
const startsFrom = ({ early }: Side, { taskIds }: Side) =>
  !!early?.from.some((f) => taskIds.includes(f.taskId));

// Two that could conflict once one of them is merged.
function pairsOf(projectId: string, sides: Side[]): Omit<Pair, "base">[] {
  const sorted = [...sides].sort((a, b) => a.item.localeCompare(b.item));
  return sorted.flatMap((a, i) =>
    sorted
      .slice(i + 1)
      .filter(
        (b) =>
          a.base === b.base &&
          (a.stack === undefined || a.stack !== b.stack) &&
          !a.taskIds.some((id) => b.taskIds.includes(id)) &&
          !startsFrom(a, b) &&
          !startsFrom(b, a),
      )
      .map((b) => ({
        key: JSON.stringify([projectId, a.item, b.item]),
        sides: [a, b] as [Side, Side],
      })),
  );
}

async function readBases(git: Git, root: string, pairs: Omit<Pair, "base">[]) {
  const sides = pairs.flatMap((pair) => pair.sides);
  const names = [...new Set(sides.map((side) => side.base))];
  const tips = await git.originCommits(root, names);
  return new Map(
    names.map((name): [string, Base] => {
      const commits = sides.flatMap((side) =>
        side.base === name && side.baseCommit ? [side.baseCommit] : [],
      );
      return [
        name,
        {
          name,
          tip: tips.get(name),
          commits: [...new Set(commits)].sort(),
        },
      ];
    }),
  );
}

async function readTree(
  trials: Trials,
  reads: Map<string, Read>,
  { branch, published, tree }: Side,
) {
  if (!tree) return;
  const { path, head, running, activity } = tree;
  const last = reads.get(path);
  const state = JSON.stringify([head, published, activity]);
  const age = last ? Date.now() - last.at : Infinity;
  if (running ? age < workingPause : age < minute && last!.state === state)
    return;
  const read = { at: Date.now(), state, running, head };
  try {
    const before =
      last && "stamp" in last.found && last.found.head === head
        ? last.found
        : undefined;
    const found = await trials.read(path, before);
    reads.set(path, { ...read, head: found.head, found });
  } catch (error) {
    const problem =
      error instanceof UnfinishedMerge
        ? `The merge in the worktree of ${branch} is not finished.`
        : `Git could not read the worktree of ${branch}.`;
    reads.set(path, { ...read, found: { problem } });
  }
}

// Chooses between the published commit and the worktree.
async function prepare(
  trials: Trials,
  { branch, published, pull, tree }: Side,
  read?: Read,
): Promise<Prepared> {
  const latest = async (): Promise<Prepared> =>
    published && (await trials.obtain(published))
      ? { work: { commit: published, unread: [] }, local: false }
      : {
          problem: `Ducky could not get the latest commit of ${branch} from ${codeName()}.`,
        };
  if (!tree || !read) return latest();
  const { found } = read;
  if ("problem" in found) return found;
  const own = { work: found, local: pull };
  if (!published) return own;
  // The agent can have committed since, and what was read then says nothing now.
  const uncommitted =
    read.head === tree.head &&
    (found.commit !== found.head || found.unread.length > 0);
  if (published === tree.head) return uncommitted ? own : latest();
  const isLocal = await trials.isLocal(published);
  if (!isLocal && !(await trials.obtain(published))) return latest();
  const behind = await trials.contains(published, tree.head);
  if (isLocal && !behind) return own;
  const more = !behind
    ? "commits that are not pushed"
    : uncommitted && "work that is not committed";
  return more
    ? {
        problem: `${codeName()} has newer commits of ${branch}, and its worktree has ${more}.`,
      }
    : latest();
}

// The code service can have a newer base than this Mac.
async function findBase(trials: Trials, { tip, commits }: Base) {
  let base = tip;
  for (const commit of commits)
    if (
      commit !== base &&
      (await trials.obtain(commit)) &&
      !(base && (await trials.contains(base, commit)))
    )
      base = commit;
  return base;
}

// The start of one of two tasks when it has the start of the other one too. Then both can
// change the same code that is not merged yet, and the default branch would hide it.
async function sharedStart(trials: Trials, works: Prepared[]) {
  const [a, b] = works.map((w) => ("work" in w ? w.work.start : undefined));
  if (!a || !b) return;
  if (a === b || (await trials.contains(a, b))) return a;
  if (await trials.contains(b, a)) return b;
}

async function compare(
  trials: Trials,
  { sides: [a, b], base }: Pair,
  works: Prepared[],
): Promise<{ at?: string; result?: Overlap["result"] }> {
  const failed = (reason: string) => ({
    result: { kind: "failed" as const, reason },
  });
  const latest = await findBase(trials, base);
  if (!latest)
    return failed(
      `Ducky could not find ${base.name}, the base of ${a.branch}, on this Mac.`,
    );
  const commit = (await sharedStart(trials, works)) ?? latest;
  const changes = await Promise.all(
    works.map((w) => "work" in w && trials.changes(commit, w.work)),
  );
  // One that changed nothing has nothing to compare, also with one that failed.
  if (works.some((w, i) => "work" in w && changes[i] === false)) return {};
  const problem = works.flatMap((w) => ("problem" in w ? [w.problem] : []))[0];
  if (problem) return failed(problem);
  const unmerged = [a, b].find((_, i) => changes[i] === undefined);
  if (unmerged)
    return failed(
      `Git could not bring ${unmerged.branch} up to date with ${base.name}.`,
    );
  const [x, y] = works.flatMap((w) => ("work" in w ? [w.work] : []));
  const found = await trials.compare(commit, x, y);
  if (!found)
    return failed(`Git stopped while it merged ${a.branch} and ${b.branch}.`);
  const { at, files, skipped } = found;
  return files.length || skipped.length
    ? { at, result: { kind: "compared", files, skipped } }
    : { at };
}

async function planOf(
  git: Git,
  project: LinkedProject,
  data: Shown,
  catalog: Pick<Catalog, "defaultBranch" | "disk" | "worktrees">,
  isOver: (agent: Agent) => boolean,
  startOn: StartOn,
  root: string,
): Promise<Plan> {
  const nothing = { project, pairs: [], leftOut: 0 };
  const sides = sidesOf(project, data, isOver);
  if (sides.most < 2) return nothing;
  const [trees, main] = await Promise.all([
    catalog.worktrees(root),
    catalog.defaultBranch(root),
  ]);
  if (!trees) return nothing;
  // Git still lists a worktree that was deleted by hand. Its folder can stay, with
  // files that a build left.
  const present: Worktrees = new Map();
  for (const [path, tree] of trees)
    if (!(await isRemoved(catalog.disk, join(path, ".git")).catch(() => false)))
      present.set(path, tree);
  const { recent, leftOut } = mostRecent(
    sides.in(present, main ? branchOf(main) : undefined).map((side) => ({
      ...side,
      early: startOn(project.sourceId, side.branch),
    })),
  );
  const pairs = pairsOf(project.id, recent);
  if (!pairs.length) return { project, pairs: [], leftOut };
  const bases = await readBases(git, root, pairs);
  return {
    project,
    pairs: pairs.map((pair) => ({
      ...pair,
      base: bases.get(pair.sides[0].base)!,
    })),
    leftOut,
  };
}

// How a task started whose branch still has code of other ones that is not merged.
type StartOn = (sourceId: string, branch: string) => EarlyStart | undefined;

// The start of the work, while its commit still has it.
async function withStart(
  trials: Trials,
  { early }: Side,
  prepared: Prepared,
): Promise<Prepared> {
  if (!early || !("work" in prepared)) return prepared;
  const { start } = early;
  const { work } = prepared;
  return (await trials.contains(work.commit, start))
    ? { ...prepared, work: { ...work, start } }
    : prepared;
}

// Finds the tasks in progress that Git cannot merge together. It compares them in the
// background, and only what changed.
export function createOverlaps(
  { disk, git }: { disk: Disk; git: Git },
  // Reads the tasks once for each answer.
  startsNow: () => StartOn = () => () => undefined,
  // Its folder where it runs. Work on another computer is not compared.
  rootOf = (project: DuckyProject) => project.sourceId,
) {
  const stop = new AbortController();
  // By checkout. What was read from a worktree is only in its store.
  const stores = new Map<
    string,
    { trials: Trials; reads: Map<string, Read> }
  >();
  const compared = new Map<string, Compared>();
  let running: Promise<void> | undefined;
  let next: Plan[] | undefined;
  // By project, from the last time that Git answered.
  let known = new Map<string, Plan>();
  let ready = false;

  async function storeOf(root: string, working: boolean) {
    const known = stores.get(root);
    if (known) {
      const { exists, openedAt, remove } = known.trials;
      const old = Date.now() - openedAt >= storeAge;
      if ((await exists()) && (working || !old)) return known;
      stores.delete(root);
      await remove().catch(() => {});
    }
    const trials = await openTrials({ disk, git }, root, stop.signal);
    const store = { trials, reads: new Map<string, Read>() };
    stores.set(root, store);
    return store;
  }

  const readOf = (root: string, { tree }: Side) =>
    tree && stores.get(root)?.reads.get(tree.path);

  const seenIn = (read?: Read) =>
    read &&
    ("problem" in read.found
      ? read.found.problem
      : [read.found.commit, ...read.found.unread]);

  // The same as `seen` until something that was compared is not true any more.
  const now = (root: string, { sides, base }: Pair) =>
    JSON.stringify([
      base,
      sides.map((side) => {
        const read = readOf(root, side);
        const stopped = !!read?.running && !side.tree?.running;
        return [
          ...[side.published, side.tree?.head, seenIn(read), stopped],
          side.early?.start,
        ];
      }),
    ]);

  async function compareAll({ project, pairs }: Plan) {
    const root = rootOf(project);
    const sides = [...new Set(pairs.flatMap((pair) => pair.sides))];
    const store = await storeOf(
      root,
      sides.some((side) => side.tree?.running),
    ).catch(() => undefined);
    store?.trials.startRound();
    const trees = new Map(sides.map((side) => [side.tree?.path, side]));
    if (store)
      await Promise.all(
        [...trees.values()].map((side) =>
          readTree(store.trials, store.reads, side),
        ),
      );
    const works = new Map(
      sides.map((side) => {
        const read = readOf(root, side);
        return [
          side,
          {
            work:
              store &&
              prepare(store.trials, side, read).then((found) =>
                withStart(store.trials, side, found),
              ),
            seen: [
              ...[side.published, read?.head, seenIn(read), false],
              side.early?.start,
            ],
          },
        ];
      }),
    );
    await Promise.all(
      pairs.map(async (pair) => {
        const [a, b] = pair.sides.map((side) => works.get(side)!);
        const found = await Promise.all([a.work, b.work]);
        const [x, y] = found;
        const { at, result } =
          store && x && y
            ? await compare(store.trials, pair, [x, y])
            : {
                result: {
                  kind: "failed" as const,
                  reason: `Git could not read the repository of ${pair.sides[0].branch}.`,
                },
              };
        const last = compared.get(pair.key);
        const same = JSON.stringify(last?.result) === JSON.stringify(result);
        compared.set(pair.key, {
          seen: JSON.stringify([pair.base, [a.seen, b.seen]]),
          at: at ?? (same && last ? last.at : new Date().toISOString()),
          local: found.map((w) => !!w && "work" in w && w.local),
          result,
        });
      }),
    );
  }

  async function run() {
    while (next && !stop.signal.aborted) {
      const plans = next;
      next = undefined;
      for (const plan of plans) await compareAll(plan).catch(() => {});
      ready = true;
    }
    running = undefined;
  }

  // What was found about these projects, without a question to Git.
  function found(own: Plan[]) {
    return own.flatMap(({ project, pairs }) =>
      pairs.flatMap((pair): Overlap[] => {
        const found = compared.get(pair.key);
        if (!found?.result) return [];
        const { at, local, result, seen } = found;
        const [a, b] = pair.sides.map(({ item, taskIds }, i) => ({
          ...{ item, taskIds },
          ...(local[i] && { local: true }),
        }));
        return [
          {
            projectId: project.id,
            sides: [a, b],
            at,
            outdated: seen !== now(rootOf(project), pair),
            result,
          },
        ];
      }),
    );
  }

  return {
    // What was last found, of every project that was compared.
    last(): Overlaps | undefined {
      const plans = [...known.values()];
      const leftOut = Object.fromEntries(
        plans.flatMap((p) => (p.leftOut ? [[p.project.id, p.leftOut]] : [])),
      );
      return ready ? { list: found(plans), leftOut } : undefined;
    },
    // Answers with what is known now, and compares what changed later.
    async show(
      data: Shown,
      catalog: Pick<Catalog, "defaultBranch" | "disk" | "worktrees">,
      isOver: (agent: Agent) => boolean,
    ): Promise<Overlaps | undefined> {
      const before = known;
      // A call can be about some projects only. The others keep what was found.
      const scope = new Set((data.projects ?? []).map((p) => p.id));
      const plans: Plan[] = [...before.values()].filter(
        ({ project }) => !scope.has(project.id),
      );
      const due: Plan[] = [];
      const startOn = startsNow();
      for (const project of data.projects ?? [])
        try {
          const plan = await planOf(
            ...([git, project, data, catalog, isOver] as const),
            ...([startOn, rootOf(project)] as const),
          );
          plans.push(plan);
          if (plan.pairs.length) due.push(plan);
        } catch {
          // Git did not answer, which does not end an overlap of this project.
          const last = before.get(project.id);
          if (last) plans.push(last);
        }
      known = new Map(plans.map((plan) => [plan.project.id, plan]));
      const leftOut = Object.fromEntries(
        plans
          .filter((p) => scope.has(p.project.id))
          .flatMap((plan) =>
            plan.leftOut ? [[plan.project.id, plan.leftOut]] : [],
          ),
      );
      const current = new Set(plans.flatMap((p) => p.pairs.map((q) => q.key)));
      for (const key of compared.keys())
        if (!current.has(key)) compared.delete(key);
      const list = found(plans.filter(({ project }) => scope.has(project.id)));
      if (due.length && !stop.signal.aborted) {
        next = [
          ...(next ?? []).filter((p) => !scope.has(p.project.id)),
          ...due,
        ];
        running ??= run();
      }
      return ready ? { list, leftOut } : undefined;
    },
    // Waits for the comparisons that run.
    idle: async () => running,
    async close() {
      stop.abort();
      await running;
      for (const { trials } of stores.values())
        await trials.remove().catch(() => {});
    },
  };
}

export type ShowOverlaps = ReturnType<typeof createOverlaps>["show"];
