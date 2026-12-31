import { hasCode } from "../shared/tasks.ts";
import { type Git } from "./git.ts";
import { type Rooted } from "./located.ts";
import { fetchDefault } from "./orchestrators/index.ts";
import { alone } from "./worktrees.ts";

// The fetches that did not begin yet. Starts that are ready together share one, and Git
// refuses two at the same time.
const queued = new Map<string, ReturnType<typeof fetchDefault>>();

// Brings the default branch of a project up to date on its computer.
export function latestDefault(git: Git, { root, ...project }: Rooted) {
  const known = queued.get(root);
  if (known) return known;
  const next = alone("fetch " + root, () => {
    queued.delete(root);
    return fetchDefault(git, root, hasCode(project));
  });
  queued.set(root, next);
  return next;
}
