import { createHash } from "node:crypto";

// The shapes and the small helpers of the repositories in `repositories.fixture.ts`.

// What a test does to a repository. `git.test.ts` has the same with the real Git.
export interface Author {
  // A repository on the branch main, without a commit.
  init(path: string, origin?: string): void;
  // Puts these files in the next commit, or all of them.
  add(cwd: string, ...paths: string[]): void;
  // Commits what was added. It can be nothing. `at` is in seconds.
  commit(cwd: string, message?: string, at?: number): string;
  // A commit on top of another one, with the same files. No branch has it.
  commitOn(cwd: string, parent: string, message?: string): string;
  // The commit of a name.
  id(cwd: string, name?: string): string;
  // Every commit that a branch leads to.
  commits(cwd: string): string[];
  // The branch it is on. Nothing for a commit without a branch.
  branchOf(cwd: string): string;
  setRef(cwd: string, ref: string, commit: string): void;
  deleteRef(cwd: string, ref: string): void;
  // Changes the address of origin, or adds it. Null removes it, with its branches.
  setOrigin(cwd: string, url: string | null): void;
  // The branch that origin/HEAD names, which does not have to exist.
  setDefault(cwd: string, branch: string | null): void;
  // Origin is this other repository from now on, whatever its address says. Null when it
  // does not answer.
  connect(cwd: string, remote: string | null): void;
  fetch(cwd: string): void;
  // On a new branch, or on this commit without one. Else on a branch that exists.
  addWorktree(
    cwd: string,
    path: string,
    on: { create: string; from?: string } | { detach: string } | string,
  ): void;
  // A clone without files of its own.
  cloneBare(from: string, path: string): void;
  removeWorktree(cwd: string, path: string): void;
  lock(cwd: string, path: string): void;
  branch(cwd: string, name: string, at?: string): void;
  renameBranch(cwd: string, name: string): void;
  // Goes to a branch, a new one, or a commit without a branch.
  checkout(
    cwd: string,
    to: { create: string } | { detach: string } | string,
  ): void;
  // Moves the branch, and gives the files of this commit back.
  reset(cwd: string, name: string): void;
  // Merges a branch with a commit of its own, which has the files of that branch.
  merge(cwd: string, name: string): string;
  // The text that Git keeps with this ID.
  textOf(cwd: string, id: string): string;
  // Merges a branch with the changes of both sides, without a conflict.
  join(cwd: string, name: string): string;
  // Puts the commits after `start` on top of another commit, without a conflict.
  replay(cwd: string, onto: string, start: string): string;
}

export type Entry = { id: string; mode: string };
export type Tree = Map<string, Entry>;

export interface Commit {
  tree: string;
  parents: string[];
  at: number;
  message?: string;
}

export interface Objects {
  texts: Map<string, Buffer>;
  trees: Map<string, Tree>;
  commits: Map<string, Commit>;
}

export interface Place {
  // Its private Git folder: the shared one for the main checkout.
  name: string | null;
  head: { branch: string } | { commit: string };
  index: Tree;
  moves: { commit: string; at: number }[];
  locked: boolean;
}

export interface Repository extends Objects {
  id: string;
  refs: Map<string, string>;
  // The branch that origin/HEAD names.
  fallback?: string;
  origin?: string;
  remote?: string;
  bare?: boolean;
  upstreams: Map<string, string>;
  places: Place[];
  // The commits that each branch was on.
  past: Map<string, string[]>;
}

export const sha = (...parts: (string | Buffer)[]) => {
  const hash = createHash("sha1");
  for (const part of parts) hash.update(part);
  return hash.digest("hex");
};

export const textId = (text: Buffer) => sha(`blob ${text.length}\0`, text);

// As Git, which a test can also give a date.
export const later = () => {
  const { GIT_COMMITTER_DATE: date } = process.env;
  return Math.floor((date ? Date.parse(date) : Date.now()) / 1000);
};

export const byName = (a: string, b: string) =>
  Buffer.from(a).compare(Buffer.from(b));

export const same = (a?: Entry, b?: Entry) =>
  a?.id === b?.id && a?.mode === b?.mode;

export const heads = "refs/heads/";
export const remotes = "refs/remotes/origin/";

// How Git fails, as `execFile` reports it.
export const failure = (more: object, stderr = "") =>
  Object.assign(Error("Command failed: git"), {
    ...{ code: null, killed: false, signal: null, stdout: "", stderr },
    ...more,
  });

export type Failure = "slow" | "not installed" | "unreadable" | number;

export const failed = (how: Failure) =>
  how === "slow"
    ? failure({ killed: true, signal: "SIGTERM" })
    : how === "not installed"
      ? // Node found no program to start, so it has no exit code.
        Object.assign(Error("spawn git ENOENT"), { code: "ENOENT" })
      : how === "unreadable"
        ? failure({ code: 128 }, "fatal: not a git repository\n")
        : failure({ code: how });

export const fatal = (message: string) =>
  failure({ code: 128 }, `fatal: ${message}\n`);

// Fails the test also when Ducky hides the error, because an answer that is only a guess
// would prove nothing.
export function unknown(what: string): never {
  const error = Error(
    `The repository in memory does not know ${what}. Teach it in server/repositories.fixture.ts, with its check in server/git.test.ts. See "Git in the tests" in .agents/docs/quality.md.`,
  );
  queueMicrotask(() => {
    throw error;
  });
  throw error;
}
