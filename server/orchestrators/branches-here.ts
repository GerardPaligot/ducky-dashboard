import { codeName } from "../../services/index.ts";
import { expandHome } from "../config.ts";
import { type Git } from "../git.ts";
import { NotStarted } from "../refusal.ts";

// The default branch of a checkout, with a code service or without one.

const remote = "origin/";

// The name of a default branch, such as "main" for "origin/main".
export const branchOf = (base: string) =>
  base.startsWith(remote) ? base.slice(remote.length) : base;

// Where Git keeps a default branch. One without "origin/" is only on this Mac.
export const refOf = (base: string) =>
  (base.startsWith(remote) ? "refs/remotes/" : "refs/heads/") + base;

const originHead = "refs/remotes/origin/HEAD";

// The same branch on this Mac and on origin.
const bothOf = (branch: string) => [refOf(branch), refOf(remote + branch)];

// The default branch that Ducky saw in a folder, for the Git of `withLocalDefaults`.
type Seeing = Git & {
  seenDefault?: (cwd: string) => Promise<string | undefined>;
};

// The default branch of a folder without a code service, on this Mac and on its origin.
// Undefined when it has no commit. Rejects when Git does not answer. Most folders need one
// question, because each refresh of a page asks it.
export async function branchHere(git: Seeing, cwd: string) {
  const seen = await git.seenDefault?.(cwd);
  const names = [...new Set([...(seen ? [seen] : []), "main", "master"])];
  let found = await git.refs(cwd, [originHead, ...names.flatMap(bothOf)]);
  const { to } = found.get(originHead) ?? {};
  const branch = to
    ? to.slice(refOf(remote).length)
    : (names.find((name) => found.has(refOf(name))) ??
      (await git.localDefault(cwd)));
  if (!branch) return;
  if (!names.includes(branch)) found = await git.refs(cwd, bothOf(branch));
  const refs = bothOf(branch).filter((ref) => found.has(ref));
  const commits = refs.map((ref) => found.get(ref)!.commit);
  return refs.length ? { branch, refs, commits } : undefined;
}

// The last commit that two of them have in common. Undefined for an origin that began with
// another commit than the folder.
const commonOf = (git: Git, cwd: string, ref: string, commit: string) =>
  git.mergeBase(cwd, ref, commit).catch((error) => {
    if (error?.code === 1) return undefined;
    throw error;
  });

// The same as one name for a new worktree. The owner merges on this Mac, so its branch can
// have more than the one of origin.
async function baseHere(git: Git, cwd: string) {
  const { branch = "", refs = [] } = (await branchHere(git, cwd)) ?? {};
  const [here, there] = refs;
  if (!here) return null;
  const isLocal = there
    ? (await git.contains(cwd, here, there)) ||
      !(await commonOf(git, cwd, here, there))
    : here === refOf(branch);
  return isLocal ? branch : remote + branch;
}

// Git for Ducky, where a folder without a code service has the default branch above. Every
// other question is about the commits, and its answer is the same.
export function withLocalDefaults(
  given: Git,
  isLocal: (root: string) => boolean,
  // The default branch that Ducky saw in this folder, when its code became "none".
  knownIn: (root: string) => string | undefined = () => undefined,
): Git {
  // The branch of the main checkout can change for a moment, so what Ducky saw is first.
  async function seenDefault(cwd: string) {
    const seen = knownIn(cwd);
    if (seen || isLocal(cwd)) return seen;
    const all = [...(await given.worktrees(cwd))];
    return knownIn(all.find(([, tree]) => tree.main)?.[0] ?? "");
  }
  const git: Seeing = Object.assign(Object.create(given) as Git, {
    seenDefault,
    async localDefault(cwd: string) {
      const seen = await seenDefault(cwd);
      const isThere = seen && (await given.refs(cwd, [refOf(seen)])).size > 0;
      return isThere ? seen : given.localDefault(cwd);
    },
  });
  return Object.assign(Object.create(git) as Git, {
    async defaultBranch(cwd: string) {
      if (isLocal(cwd)) return baseHere(git, cwd);
      const set = await git.defaultBranch(cwd);
      if (set || !knownIn(cwd)) return set;
      // A first push to a new code service does not set origin/HEAD.
      const { branch = "", refs = [] } = (await branchHere(git, cwd)) ?? {};
      if (!branch) return null;
      return refs.includes(refOf(remote + branch)) ? remote + branch : branch;
    },
  });
}

// Where the work of a commit starts there. Each of the two branches can be behind the other,
// so the later start counts. `beyond` is false once one of them has the commit.
export async function forkHere(git: Git, cwd: string, commit: string) {
  const { branch, refs } = (await branchHere(git, cwd)) ?? { refs: [] };
  if (!branch) return;
  let start = "";
  let beyond = true;
  for (const ref of refs) {
    const found = await commonOf(git, cwd, ref, commit);
    if (!found) continue;
    if (!start || (await git.contains(cwd, found, start))) start = found;
    if (await git.contains(cwd, ref, commit)) beyond = false;
  }
  return start ? { start, base: branch, beyond } : undefined;
}

// How many commits are not in the default branch. The one of this Mac and the one of origin
// both count, and nothing else is a proof. Rejects when there is none.
export async function countHere(git: Git, cwd: string, commit: string) {
  const { commits = [] } = (await branchHere(git, cwd)) ?? {};
  return countBeyondAll(git, cwd, commit, commits);
}

// The same for the commits of these two, so its answer never changes.
export async function countBeyondAll(
  git: Git,
  cwd: string,
  commit: string,
  known: string[],
) {
  if (!known.length) throw Error("no default branch");
  const counts = known.map((one) => git.countBeyond(cwd, commit, one));
  return Math.min(...(await Promise.all(counts)));
}

// Brings the branch of origin up to date, if there is one and it answers.
async function refreshHere(git: Git, cwd: string) {
  const { branch } = (await branchHere(git, cwd)) ?? {};
  if (branch) await git.refreshBranch(cwd, branch).catch(() => {});
}

// Null when origin/HEAD is not set. Rejects when Git does not answer.
export const defaultBranch = (git: Git, cwd: string) =>
  git.defaultBranch(cwd).catch(() => {
    throw new NotStarted(
      "Git could not read the default branch of the project, so Ducky started nothing. Try again.",
      true,
    );
  });

export const noDefaultBranch = (linksCode = true) =>
  linksCode
    ? "Set origin/HEAD before launching a worktree."
    : "Make the first commit in this folder before you start an agent.";

// Brings the default branch up to date with the code service, so that a new worktree has
// the latest merge. Rejects when the code service does not answer.
export async function fetchDefault(
  git: Git,
  cwd: string,
  // Without a code service, nothing has to answer.
  linksCode = true,
): Promise<{ base: string } | { reason: string }> {
  if (!linksCode) await refreshHere(git, cwd);
  const base = await defaultBranch(git, cwd);
  if (!base) return { reason: noDefaultBranch(linksCode) };
  if (!linksCode) return { base };
  const current = await git.remoteDefault(cwd);
  if (!current) throw Error(codeName() + " named no default branch");
  if ("origin/" + current !== base)
    return {
      reason: `The default branch is ${current} on ${codeName()}, but origin/HEAD is ${base} on this Mac. Run git remote set-head origin --auto in the project.`,
    };
  await git.fetchBranch(cwd, current);
  return { base };
}

// The default branch, or null without one. Gets its latest commit first, if origin
// answers.
export async function startBranch(
  git: Git,
  cwd: string,
  linksCode = true,
): Promise<string | null> {
  if (!linksCode) {
    await refreshHere(git, cwd);
    const base = await defaultBranch(git, cwd);
    return base && branchOf(base);
  }
  const base = await defaultBranch(git, cwd);
  if (!base) return null;
  const branch = base.slice("origin/".length);
  await git.refreshBranch(cwd, branch).catch(() => {});
  return git.commitAt(cwd, "refs/remotes/" + base).then(
    () => branch,
    () => null,
  );
}

export const cleanCheckout = async (git: Git, cwd: string) =>
  (await git.uncommitted(expandHome(cwd)).catch(() => null)) === "";
