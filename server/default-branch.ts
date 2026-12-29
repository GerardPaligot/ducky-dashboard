import { type DuckyProject } from "../shared/schema/projects.ts";
import { hasCode } from "../shared/tasks.ts";
import { type Git } from "./git.ts";
import { fetchDefault } from "./orchestrators/index.ts";
import { alone } from "./worktrees.ts";

// The fetches that did not begin yet. Starts that are ready together share one, and Git
// refuses two at the same time.
const queued = new Map<string, ReturnType<typeof fetchDefault>>();

// Brings the default branch of a project up to date on this Mac.
export function latestDefault(
  git: Git,
  { sourceId, ...project }: DuckyProject,
) {
  const known = queued.get(sourceId);
  if (known) return known;
  const next = alone("fetch " + sourceId, () => {
    queued.delete(sourceId);
    return fetchDefault(git, sourceId, hasCode(project));
  });
  queued.set(sourceId, next);
  return next;
}
