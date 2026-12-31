import { join } from "node:path";
import { plain } from "./git-both.fixture.ts";
import { type Git, type Programs, type Store } from "./git.ts";

// One call of each question, with a commit that every side has. A new question does not
// compile without a line here.

export const calls: {
  [K in keyof Git]: (git: Git, cwd: string, head: string) => unknown;
} = {
  sharedFolder: (git, cwd) => git.sharedFolder(cwd),
  sharedFolderOf: (git, cwd) => git.sharedFolderOf(cwd),
  checkoutOf: (git, cwd) => git.checkoutOf(cwd),
  originUrl: (git, cwd) => git.originUrl(cwd),
  worktrees: (git, cwd) => git.worktrees(cwd),
  defaultBranch: (git, cwd) => git.defaultBranch(cwd),
  localDefault: (git, cwd) => git.localDefault(cwd),
  refs: (git, cwd) => git.refs(cwd, ["refs/heads/"]),
  originBranches: (git, cwd) => git.originBranches(cwd),
  originCommits: (git, cwd) => git.originCommits(cwd, ["main"]),
  branchesOf: (git, cwd) => git.branchesOf(cwd, "main"),
  head: (git, cwd) => git.head(cwd),
  commitAt: (git, cwd) => git.commitAt(cwd, "main"),
  contains: (git, cwd, head) => git.contains(cwd, "main", head),
  beyondRef: (git, cwd, head) => git.beyondRef(cwd, head, "refs/heads/main"),
  beyondOrigin: (git, cwd, head) => git.beyondOrigin(cwd, head),
  countBeyondOrigin: (git, cwd, head) => git.countBeyondOrigin(cwd, head),
  follow: (git, cwd) => git.follow(cwd, "main", "fix/one"),
  unfollow: (git, cwd) => git.unfollow(cwd, "main"),
  remoteBranches: (git, cwd) => git.remoteBranches(cwd),
  remoteDefault: (git, cwd) => git.remoteDefault(cwd),
  fetchBranch: (git, cwd) => git.fetchBranch(cwd, "main"),
  refreshBranch: (git, cwd) => git.refreshBranch(cwd, "main"),
  uncommitted: (git, cwd) => git.uncommitted(cwd),
  uncommittedFiles: (git, cwd) => git.uncommittedFiles(cwd),
  entries: (git, cwd) => git.entries(cwd, "HEAD"),
  entryNames: (git, cwd) => git.entryNames(cwd, "HEAD"),
  filesAt: (git, cwd) => git.filesAt(cwd, "HEAD", ["one.txt"]),
  textAt: (git, cwd, head) => git.textAt(cwd, head, "one.txt"),
  isIgnored: (git, cwd) => git.isIgnored(cwd, "one.txt"),
  excludeFile: (git, cwd) => git.excludeFile(cwd),
  ignoredIn: (git, cwd) => git.ignoredIn(cwd, "specs"),
  ignoredOutside: (git, cwd) => git.ignoredOutside(cwd, "specs"),
  keepText: (git, cwd) => git.keepText(cwd, "text"),
  topFolder: (git, cwd) => git.topFolder(cwd),
  mergeBase: (git, cwd) => git.mergeBase(cwd, "main"),
  replacedIn: (git, cwd, head) => git.replacedIn(cwd, head, head),
  blame: (git, cwd, head) => git.blame(cwd, head, "one.txt", ["1,1"]),
  mainline: (git, cwd) => git.mainline(cwd, "main"),
  after: (git, cwd, head) => git.after(cwd, head, "main"),
  commitsBetween: (git, cwd, head) => git.commitsBetween(cwd, head, "main"),
  sizeOf: (git, cwd, head) => git.sizeOf(cwd, head),
  tryJoin: (git, cwd, head) => git.tryJoin(cwd, head, "main"),
  commitJoin: (git, cwd, head) => git.commitJoin(cwd, head, [head]),
  keepCommit: (git, cwd, head) => git.keepCommit(cwd, "one", head),
  dropCommit: (git, cwd) => git.dropCommit(cwd, "one"),
  keepPush: (git, cwd, head) => git.keepPush(cwd, "one", head),
  dropPush: (git, cwd) => git.dropPush(cwd, "one"),
  replayOnto: (git, cwd, head) =>
    git.replayOnto(cwd, { start: head, head, onto: "main" }),
  moveTo: (git, cwd, head) => git.moveTo(cwd, head),
  detachAt: (git, cwd, head) => git.detachAt(cwd, head),
  treeOf: (git, cwd, head) => git.treeOf(cwd, head),
  pushOver: (git, cwd, head) =>
    git.pushOver(cwd, { branch: "work", from: head, to: head, onto: head }),
  hasMerges: (git, cwd, head) => git.hasMerges(cwd, head, "main"),
  marksOf: (git, cwd, head) => git.marksOf(cwd, head, "main"),
  markOf: (git, cwd, head) => git.markOf(cwd, head),
  changedSince: (git, cwd, head) => git.changedSince(cwd, head),
  statusSince: (git, cwd, head) => git.statusSince(cwd, head),
  linesSince: (git, cwd, head) => git.linesSince(cwd, head),
  untracked: (git, cwd) => git.untracked(cwd),
  patchSince: (git, cwd, head) => git.patchSince(cwd, head, "one.txt"),
  patchOfNew: (git, cwd) => git.patchOfNew(cwd, "one.txt"),
  statusOf: (git, cwd) => git.statusOf(cwd),
  placeOf: (git, cwd) => git.placeOf(cwd),
  movedAt: (git, cwd) => git.movedAt(cwd),
  committedAt: (git, cwd, head) => git.committedAt(cwd, head),
  indexed: (git, cwd) => git.indexed(cwd),
  history: (git, cwd) => git.history(cwd, join(cwd, ".git")),
  branchHistory: (git, cwd) => git.branchHistory(cwd),
  lostWith: (git, cwd, head) =>
    git.lostWith(cwd, join(cwd, ".git"), [head], []),
  hasStaged: (git, cwd) => git.hasStaged(cwd, join(cwd, ".git")),
  countBeyond: (git, cwd, head) => git.countBeyond(cwd, head, "main"),
  tipOf: (git, cwd) => git.tipOf(cwd, "main"),
  originBranchesWith: (git, cwd, head) => git.originBranchesWith(cwd, head),
  upstreams: (git, cwd) => git.upstreams(cwd),
  moduleHistory: (git, cwd) => git.moduleHistory(cwd),
  moduleCommits: (git, cwd, head) => git.moduleCommits(cwd, [head]),
  removeWorktree: (git, cwd) => git.removeWorktree(cwd, cwd + "-tree"),
  fetchCommit: (git, cwd, head) => git.fetchCommit(cwd, cwd, head),
  openStore: (git, cwd) =>
    git.openStore(cwd, cwd, new AbortController().signal).create(),
};

type Index = ReturnType<Store["withIndex"]>;
export const noPrograms: Programs = {
  ...{ filters: new Set(), drivers: new Set(), driver: undefined, env: {} },
};
export const storeCalls: {
  [K in Exclude<keyof Store, "withIndex">]: (
    store: Store,
    cwd: string,
    head: string,
  ) => unknown;
} = {
  create: (store) => store.create(),
  objects: (store) => store.objects(),
  // Only the real Git has settings to give.
  programs: async (store, cwd) => {
    const { filters, drivers, driver } = await store.programs(cwd);
    return plain({ filters, drivers, driver });
  },
  has: (store, _, head) => store.has(head),
  rootHas: (store, _, head) => store.rootHas(head),
  contains: (store, _, head) => store.contains(head, head),
  commitTree: (store, _, head) => store.commitTree(head, head),
  merge: (store, _, head) => store.merge(head, head, head),
  changed: (store, _, head) => store.changed(head, head),
  mergeAttributes: (store, _, head) =>
    store.mergeAttributes(["one.txt"], head, noPrograms),
  locate: (store, cwd) => store.locate(cwd),
};
export const indexCalls: { [K in keyof Index]: (index: Index) => unknown } = {
  changed: (index) => index.changed(),
  isMerging: (index) => index.isMerging(),
  filterAttributes: (index) => index.filterAttributes(["one.txt"]),
  recorded: (index) => index.recorded(),
  update: (index) => index.update(["one.txt"]),
  writeTree: (index) => index.writeTree(),
};
