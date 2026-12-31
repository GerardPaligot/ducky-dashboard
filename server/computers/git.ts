import {
  computerOf,
  isFolder,
  pathOf,
  placeOn,
  type ComputerId,
} from "../../shared/places.ts";
import { type Git } from "../git.ts";
import { ComputerAway } from "./away.ts";

// Git for every place. The computer of the first folder answers, and its own Git sees only its
// own paths.

type Named = (path: string) => string;

// What an answer has that is a path. The other ones are only about commits, or have paths that
// start from the folder.
const same = <T>(answer: T) => answer;
const place = (answer: string, named: Named) => named(answer);

// A new question does not compile without a line here.
const answers: {
  [K in Exclude<keyof Git, "openStore">]: (
    answer: Awaited<ReturnType<Git[K]>>,
    named: Named,
  ) => Awaited<ReturnType<Git[K]>>;
} = {
  sharedFolder: place,
  sharedFolderOf: place,
  topFolder: place,
  excludeFile: place,
  checkoutOf: ({ top, folder, shared }, named) => ({
    ...{ top: named(top), folder: named(folder), shared: named(shared) },
  }),
  placeOf: (found, named) => ({
    ...found,
    ...{ top: named(found.top), folder: named(found.folder) },
  }),
  worktrees: (all, named) =>
    new Map([...all].map(([path, tree]) => [named(path), tree])),
  originUrl: same,
  defaultBranch: same,
  localDefault: same,
  refs: same,
  originBranches: same,
  originCommits: same,
  branchesOf: same,
  head: same,
  commitAt: same,
  contains: same,
  beyondRef: same,
  beyondOrigin: same,
  countBeyondOrigin: same,
  follow: same,
  unfollow: same,
  remoteBranches: same,
  remoteDefault: same,
  fetchBranch: same,
  refreshBranch: same,
  uncommitted: same,
  uncommittedFiles: same,
  entries: same,
  entryNames: same,
  filesAt: same,
  textAt: same,
  isIgnored: same,
  ignoredIn: same,
  ignoredOutside: same,
  keepText: same,
  mergeBase: same,
  replacedIn: same,
  blame: same,
  mainline: same,
  after: same,
  commitsBetween: same,
  sizeOf: same,
  tryJoin: same,
  commitJoin: same,
  keepCommit: same,
  dropCommit: same,
  keepPush: same,
  dropPush: same,
  replayOnto: same,
  moveTo: same,
  detachAt: same,
  treeOf: same,
  pushOver: same,
  hasMerges: same,
  marksOf: same,
  markOf: same,
  changedSince: same,
  statusSince: same,
  linesSince: same,
  untracked: same,
  patchSince: same,
  patchOfNew: same,
  statusOf: same,
  movedAt: same,
  committedAt: same,
  indexed: same,
  history: same,
  branchHistory: same,
  lostWith: same,
  hasStaged: same,
  countBeyond: same,
  tipOf: same,
  originBranchesWith: same,
  upstreams: same,
  moduleHistory: same,
  moduleCommits: same,
  removeWorktree: same,
  fetchCommit: same,
};

const computerIn = (value: unknown) =>
  typeof value === "string" && isFolder(value) ? computerOf(value) : undefined;

// The arguments as that computer knows them. One question is never about two computers.
function without(args: unknown[], computer: ComputerId | undefined) {
  return args.map((arg) => {
    const other = computerIn(arg);
    if (other && other !== computer)
      throw Error("One question to Git is about one computer.");
    return other ? pathOf(arg as string) : arg;
  });
}

function storeAt(
  git: Git,
  computer: ComputerId,
  ...args: Parameters<Git["openStore"]>
): ReturnType<Git["openStore"]> {
  const own = (path: string) => without([path], computer)[0] as string;
  const [root, store, signal] = args;
  const ask = git.openStore(own(root), own(store), signal);
  return {
    // `objects` stays as it is, because Git reads it there.
    ...ask,
    programs: (cwd) => ask.programs(own(cwd)),
    async locate(worktree) {
      const found = await ask.locate(own(worktree));
      return { ...found, folder: placeOn(computer, found.folder) };
    },
    withIndex: (worktree, index, settings) =>
      ask.withIndex(own(worktree), own(index), settings),
  };
}

export function gitOf(
  here: Git,
  // Undefined for a computer that is off or not known.
  gitAt: (computer: ComputerId) => Git | undefined,
): Git {
  const there = (computer: ComputerId) => {
    const git = gitAt(computer);
    if (!git) throw new ComputerAway(computer);
    return git;
  };
  const asks = Object.entries(answers).map(([name, answer]) => [
    name,
    (...args: unknown[]) => {
      const computer = computerIn(args[0]);
      const question = (git: Git) =>
        git[name as keyof Git] as (...args: unknown[]) => Promise<unknown>;
      if (!computer && !args.some(computerIn))
        return question(here).apply(here, args);
      return (async () => {
        const own = without(args, computer);
        const git = there(computer!);
        return (answer as (answer: unknown, named: Named) => unknown)(
          await question(git).apply(git, own),
          (path) => placeOn(computer, path),
        );
      })();
    },
  ]);
  return Object.assign(Object.create(here) as Git, {
    ...Object.fromEntries(asks),
    openStore(...args: Parameters<Git["openStore"]>) {
      const computer = computerIn(args[0]);
      if (!computer && !args.some(computerIn)) return here.openStore(...args);
      without(args, computer);
      return storeAt(there(computer!), computer!, ...args);
    },
  });
}
