// The commits of the world in memory, and the few questions that a workflow asks Git.
import { type Disk } from "./computers/disk.ts";
import { type Git } from "./git.ts";

// The parents of each commit, and what tells the same change apart from another one.
export type Commits = Record<string, { parents: string[]; mark: string }>;

type Known = {
  commits: Commits;
  head: string;
  main: string;
  clash?: true;
  ids: number;
};

const idOf = (n: number) => n.toString(16).padStart(40, "0");

export const commits = { base: idOf(1), earlier: idOf(2) };

export const firstCommits = (early: boolean) => ({
  commits: {
    [commits.base]: { parents: [], mark: commits.base },
    [commits.earlier]: { parents: [commits.base], mark: commits.earlier },
  } as Commits,
  head: early ? commits.earlier : commits.base,
  main: commits.base,
});

export function grow(
  { commits, ids }: Pick<Known, "commits" | "ids">,
  parents: string[],
  mark?: string,
) {
  const id = idOf(1000 + ids);
  return {
    id,
    commits: { ...commits, [id]: { parents, mark: mark ?? id } },
  };
}

// Every commit that one contains, itself first.
export function within(commits: Commits, id: string) {
  const found = new Set([id]);
  for (const one of found)
    for (const parent of commits[one]?.parents ?? []) found.add(parent);
  return found;
}

export function gitOf(
  now: () => Known,
  { branch, path, root }: { branch: string; path: string; root: string },
  // Says what it does not have.
  strict: <T>(name: string, has: object) => T,
) {
  const at = (ref: string) =>
    /origin|(^|\/)main$/.test(ref)
      ? now().main
      : ref.endsWith(branch)
        ? now().head
        : ref;
  const inside = (of: string) => within(now().commits, at(of));
  const beyond = (head: string, ref: string) => {
    const known = inside(ref);
    return [...inside(head)].filter((id) => !known.has(id));
  };
  const has: Partial<Record<keyof Git | "seenDefault", unknown>> = {
    branchesOf: async (_: string, name: string) =>
      name === branch ? [branch] : [],
    worktrees: async () =>
      new Map([
        [root, { branch: "main", head: now().main }],
        [path, { branch, head: now().head }],
      ]),
    defaultBranch: async () => "origin/main",
    seenDefault: undefined,
    localDefault: async () => "main",
    refs: async (_: string, names: string[]) =>
      new Map(
        [
          ["refs/heads/main", now().main] as const,
          ["refs/heads/" + branch, now().head] as const,
        ].flatMap(([ref, commit]) =>
          names.includes(ref) ? [[ref, { commit, to: "" }]] : [],
        ),
      ),
    commitAt: async (_: string, ref: string) => at(ref),
    uncommitted: async () => "",
    uncommittedFiles: async () => [],
    beyondOrigin: async (_: string, head: string) =>
      beyond(head, "origin/main")[0] ?? "",
    beyondRef: async (_: string, head: string, ref: string) =>
      beyond(head, ref)[0] ?? "",
    contains: async (_: string, of: string, commit: string) =>
      inside(of).has(at(commit)),
    mergeBase: async (_: string, a: string, b: string) => {
      const known = inside(a);
      return [...inside(b)].find((id) => known.has(id))!;
    },
    hasMerges: async (_: string, from: string, to: string) =>
      beyond(to, from).some((id) => now().commits[id].parents.length > 1),
    tryJoin: async () => ({ paths: now().clash ? ["src/app.ts"] : [] }),
    statusSince: async () => [{ path: "src/app.ts", status: "M" }],
    linesSince: async () => new Map([["src/app.ts", { added: 9, removed: 1 }]]),
    marksOf: async (_: string, from: string, to: string) =>
      beyond(to, from).map((id) => ({ id, mark: now().commits[id].mark })),
    markOf: async (_: string, id: string) => now().commits[id]?.mark,
    dropCommit: async () => {},
    // Ducky hides the design from Git.
    isIgnored: async () => true,
    countBeyond: async (_: string, head: string, ref: string) =>
      beyond(head, ref).length,
  };
  return strict<Git>("git", has);
}

// These folders are there, and nothing else.
export const diskOf = (
  folders: string[],
  strict: <T>(name: string, has: object) => T,
) =>
  strict<Disk>("disk", {
    infos: async (places: string[]) =>
      places.map((place) =>
        folders.includes(place) ? {} : { code: "ENOENT" },
      ),
    real: async (place: string) => place,
  });
