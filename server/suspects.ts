// Which pull requests brought the lines that a change takes away. It asks only the Git of
// this Mac.
import { type Git } from "./git.ts";

// Git reads the history of each file, so a very large change would take minutes.
const mostFiles = 100;

// The commits that wrote the most lines. The others say little.
const mostCommits = 20;

// The pull request that the title of a commit in a default branch names.
function pullIn(title: string) {
  const found = title.match(/^Merge pull request #(\d+)|\(#(\d+)\)$/);
  return found ? Number(found[1] ?? found[2]) : undefined;
}

// The commit that brought a pull request into this branch, and the one before it.
export async function landingOf(
  git: Git,
  cwd: string,
  branch: string,
  number: number,
) {
  const commits = await git.mainline(cwd, branch);
  const at = commits.findIndex(({ title }) => pullIn(title) === number);
  const before = commits.at(at + 1);
  return at < 0 || !before
    ? undefined
    : { base: before.id, head: commits[at].id };
}

// How many of the lines that `head` changes or removes, since it left `base`, each pull
// request wrote last.
export async function writersOf(
  git: Git,
  cwd: string,
  base: string,
  head: string,
): Promise<Map<number, number>> {
  const old = await git.mergeBase(cwd, base, head);
  const replaced = await git.replacedIn(cwd, old, head);
  if (replaced.size > mostFiles) throw Error("Too many files");
  const counts = new Map<string, number>();
  for (const [path, ranges] of replaced)
    if (ranges.length)
      for (const id of await git.blame(cwd, old, path, ranges))
        counts.set(id, (counts.get(id) ?? 0) + 1);
  const mainline = await git.mainline(cwd, old);
  const written = new Map<number, number>();
  const most = [...counts].sort((a, b) => b[1] - a[1]).slice(0, mostCommits);
  for (const [id, lines] of most) {
    // A merge brought the ones that the branch does not have itself.
    let brought = mainline.find((c) => c.id === id);
    if (!brought) {
      const later = await git.after(cwd, id, old);
      brought = mainline.findLast((c) => later.has(c.id));
    }
    const number = brought && pullIn(brought.title);
    if (number) written.set(number, (written.get(number) ?? 0) + lines);
  }
  return written;
}
