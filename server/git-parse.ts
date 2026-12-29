export type Worktrees = Map<
  string,
  { branch: string; head: string; main: boolean; locked: boolean }
>;

// The first worktree that Git lists is the main checkout.
export function parseWorktrees(output: string) {
  const found: Worktrees = new Map();
  const entry = (main: boolean) => ({
    branch: "",
    head: "",
    main,
    locked: false,
  });
  let current = entry(true);
  let path = "";
  for (const field of output.split("\0")) {
    if (field.startsWith("worktree ")) {
      current = entry(!path);
      path = field.slice("worktree ".length);
      found.set(path, current);
    }
    // A bare repository has no files of its own.
    if (field === "bare") found.delete(path);
    if (/^locked\b/.test(field)) current.locked = true;
    if (field.startsWith("HEAD ")) current.head = field.slice("HEAD ".length);
    if (field.startsWith("branch refs/heads/"))
      current.branch = field.slice("branch refs/heads/".length);
  }
  return found;
}
