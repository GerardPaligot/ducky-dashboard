// The skills that a project has in its own folder, and when each one says that it runs.
import { join } from "node:path";
import { ownJob, whenLimit } from "../shared/schema/own-job.ts";
import { type ProjectSkill } from "../shared/schema/own-bots.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { defaultCommit } from "./compass-files.ts";
import { tooLong } from "./git.ts";
import { rootAt } from "./located.ts";
import { type Services } from "./services.ts";
import { inBatches } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";

const folders = [".claude/skills", ".agents/skills"];

const most = 50;

// The block at its start is short.
const longest = 8192;

const isName = (name: string) =>
  ownJob.shape.skill.unwrap().safeParse(name).success;

const pathIn = (folder: string, name: string) => `${folder}/${name}/SKILL.md`;

// The line `schedule:` of the block between the first two lines of dashes. Nothing else of the
// file counts.
export function scheduleOf(file: string): string | undefined {
  const [first, ...lines] = file.split(/\r?\n/);
  const end = lines.indexOf("---");
  if (first !== "---" || end < 0) return;
  const said = lines
    .slice(0, end)
    .flatMap((line) => /^schedule:(.*)$/s.exec(line)?.[1] ?? [])
    .at(0)
    ?.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ")
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();
  return said ? said.slice(0, whenLimit).trim() : undefined;
}

// Those of its folder now, for the form. A folder that is not there has none.
export async function skillsOf(
  { disk }: Pick<Services, "disk">,
  { projects }: Pick<Stores, "projects">,
  project: DuckyProject,
): Promise<ProjectSkill[]> {
  const root = rootAt(projects, project);
  const found = new Map<string, string>();
  for (const folder of folders)
    for (const { name } of await disk.list(join(root, folder)).catch(() => []))
      if (isName(name) && !found.has(name))
        found.set(name, pathIn(folder, name));
  const skills: ProjectSkill[] = [];
  // Never more reads than the form can show.
  const chosen = [...found].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, most);
  await inBatches(chosen, async ([name, path]) => {
    const file = await disk
      .read(join(root, path), { limit: longest })
      .catch(() => undefined);
    if (!file) return;
    const schedule = scheduleOf(file.bytes.toString("utf8"));
    skills.push({ name, ...(schedule && { schedule }) });
  });
  return skills.sort((a, b) => (a.name < b.name ? -1 : 1));
}

// Where a skill is in the latest commit of the default branch, which its agent starts from.
// Undefined when it is not there. It throws when Git does not answer.
export async function skillPath(
  { git }: Pick<Services, "git">,
  { projects }: Pick<Stores, "projects">,
  project: DuckyProject,
  name: string,
): Promise<string | undefined> {
  const root = rootAt(projects, project);
  const commit = await defaultCommit({ git }, root);
  if (!commit) throw Error("Unknown default branch");
  for (const folder of folders) {
    const path = pathIn(folder, name);
    const text = await git
      .textAt(root, commit, path)
      .catch((error: unknown) => {
        // It is there, and only its agent reads it.
        if ((error as Error).message === tooLong) return tooLong;
        throw error;
      });
    if (text !== undefined) return path;
  }
}
