import { type Early } from "../shared/schema/early.ts";
import { type LocalWork } from "../shared/schema/local.ts";
import { type ChangedFile } from "../shared/schema/rules.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Git } from "./git.ts";
import { forkHere } from "./orchestrators/index.ts";

const states: Record<string, ChangedFile["status"]> = {
  ...{ A: "added", D: "removed" },
};

// What a change has, without the code service.
export async function readFiles(
  git: Git,
  sourceId: string,
  start: string,
  commit: string,
): Promise<ChangedFile[]> {
  const [files, lines] = await Promise.all([
    git.statusSince(sourceId, start, commit),
    git.linesSince(sourceId, start, commit),
  ]);
  return files.map(({ path, status }) => {
    const { added = 0, removed = 0 } = lines.get(path) ?? {};
    return {
      ...{ path, lines: added + removed },
      status: states[status] ?? "changed",
    };
  });
}

// A commit of a task, and what Ducky knows about where it began.
export type OwnWork = Required<Pick<LocalWork, "commit" | "base">> & {
  early?: Pick<Early, "start" | "end">;
  // Its project had no code service when it started.
  stays?: true;
  // The commit that its reviewers read, which keeps its start.
  reviewed?: Pick<LocalWork, "commit" | "start">;
};

// The same for a run whose reviewers have a commit to read.
export const ownWork = ({ early, local, next }: Run, commit: string) => ({
  ...{ commit, base: local!.base!, early, reviewed: local },
  stays: next.local?.stays,
});

// Throws when Git fails, where `git.contains` answers false.
export const isInside = async (
  git: Git,
  root: string,
  inner: string,
  commit: string,
) => !(await git.beyondRef(root, inner, commit));

// Where the changes of this task begin, for this commit of its branch.
export async function ownStart(
  git: Git,
  root: string,
  { base, commit, early, reviewed, stays }: OwnWork,
) {
  if (reviewed?.start && reviewed.commit === commit) return reviewed.start;
  if (stays) {
    const start = (await forkHere(git, root, commit))?.start ?? reviewed?.start;
    if (!start) throw Error("no default branch");
    return start;
  }
  // Once the branch has the merged code, Git may no longer have the start.
  const isUpdated =
    !!early?.end && (await isInside(git, root, early.end.onto, commit));
  return early && !isUpdated && (await isInside(git, root, early.start, commit))
    ? early.start
    : git.mergeBase(root, "refs/remotes/origin/" + base, commit);
}

// The one way to get only the changes of a task: its start and its files.
export async function ownChange(git: Git, root: string, work: OwnWork) {
  const start = await ownStart(git, root, work);
  return { start, files: await readFiles(git, root, start, work.commit) };
}
