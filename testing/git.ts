// The only test files that can start Git, each with its reason. A file joins only if it
// tests Git itself, or protects work from being lost. See "Git in the tests" in
// .agents/docs/quality.md.
export const withGit: Record<string, string> = {
  "deploy/install.test.ts": "installs a commit of a repository",
  "deploy/release-repository.test.ts":
    "releases a commit of another repository",
  "deploy/release-return.test.ts": "returns to a commit of a repository",
  "deploy/release.test.ts": "releases a commit of a repository",
  "server/changes.test.ts": "reads the changes of an agent as Git writes them",
  "server/cleanup-removals.test.ts": "removes worktrees without losing work",
  "server/cleanup.test.ts": "removes worktrees without losing work",
  "server/computers/git.test.ts":
    "compares Git on this Mac and through the helper",
  "server/computers/helper.test.ts":
    "asks another computer for its programs, and Git is one",
  "server/git-joins.test.ts": "joins and replays the work of tasks",
  "server/git-remotes.test.ts":
    "pushes to a local remote, and never over another branch",
  "server/git.test.ts": "compares the repository in memory with Git",
  "server/overlaps.test.ts": "merges the work of tasks",
  "server/reading-git.test.ts": "moves the reading folder without losing work",
  "server/specs.test.ts": "hides a design from Git",
  "server/trials.test.ts": "merges the work of tasks",
};
