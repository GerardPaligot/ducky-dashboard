import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import {
  type Disk,
  infoOf,
  isGone,
  isMissing,
  readText,
} from "./computers/disk.ts";
import { type Git } from "./git.ts";
import { readReal } from "./real-files.ts";
import { Refusal } from "./refusal.ts";
import { type Services } from "./services.ts";
import { alone } from "./worktrees.ts";

// The file of a design, in the worktree of its task.

type Files = Pick<Services, "disk" | "git">;

const folder = "specs";

const sizeLimit = 64 * 1024;

const slugLimit = 60;

// Larger files with the same size are taken for the same one.
const compareLimit = 1024 * 1024;

// Only these characters, so the name means the same to Git, a prompt and a command.
const slugOf = (title: string) =>
  title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, slugLimit)
    .replace(/^-|-$/g, "") || "design";

// The files of the folder that this commit has. A Mac can take "Specs" for the same one.
async function trackedAt(git: Git, cwd: string, commit: string) {
  const found = (await git.entries(cwd, commit)).filter(
    ({ name }) => name.toLowerCase() === folder,
  );
  if (found.some(({ type }) => type !== "tree"))
    throw new Refusal(
      409,
      `This project has a file named ${folder}, where the folder of the design must be. Start without a design.`,
    );
  const names = await Promise.all(
    found.map(({ name }) => git.entryNames(cwd, `${commit}:${name}`)),
  );
  return names.flat();
}

// A name that the project does not use, with "/" between its parts.
export async function nameSpec(
  git: Git,
  cwd: string,
  commit: string,
  title: string,
) {
  const taken = new Set(
    (await trackedAt(git, cwd, commit)).map((name) => name.toLowerCase()),
  );
  const slug = slugOf(title);
  let name = slug + ".md";
  for (let n = 2; taken.has(name); n++) name = `${slug}-${n}.md`;
  return folder + "/" + name;
}

// A name beside the design that nothing in its worktree has. `taken` are those of
// earlier opinions, which can still get their file.
export async function nameOpinion(
  disk: Disk,
  worktree: string,
  design: string,
  taken: string[],
) {
  const start = design.replace(/\.md$/, "-opinion");
  const isFree = async (path: string) =>
    !taken.includes(path) && (await isGone(disk, join(worktree, path)));
  let path = start + ".md";
  for (let n = 2; !(await isFree(path)); n++) path = `${start}-${n}.md`;
  return path;
}

const note = "# Ducky added the next line, for the designs of tasks.";

const whole = `/${folder}/`;

const linesOf = async (disk: Disk, rules: string) =>
  (
    await readText(disk, rules).catch((error) => {
      if (isMissing(error)) return "";
      throw error;
    })
  ).split(/\r?\n/);

async function addRules(
  disk: Disk,
  rules: string,
  lines: string[],
  added: string[],
) {
  await disk.makeFolder(dirname(rules));
  // The file may not end with a new line.
  const start = lines.at(-1) ? "\n" : "";
  await disk.append(rules, start + added.join("\n") + "\n");
}

// The last rule wins, so an earlier one can be without effect.
const applies = (lines: string[], rule: string) =>
  lines.lastIndexOf(rule) > lines.lastIndexOf("!" + whole);

// The folder can get files of the project after Ducky hid all of it. Then only the files
// of these designs stay hidden. A rule that Ducky did not add stays.
export async function narrowRules(
  { disk, git }: Files,
  cwd: string,
  commit: string,
  designs: string[],
) {
  const rules = await git.excludeFile(cwd);
  await alone("rules " + rules, async () => {
    const lines = await linesOf(disk, rules);
    const ours = lines[lines.lastIndexOf(whole) - 1] === note;
    if (!applies(lines, whole) || !ours) return;
    if (!(await trackedAt(git, cwd, commit)).length) return;
    const files = [...new Set(designs)].map((path) => "/" + path);
    await addRules(disk, rules, lines, ["!" + whole, ...files]);
  });
}

// Makes Git ignore the file, on this Mac only. Answers why it does not.
export async function hideSpec(
  { disk, git }: Files,
  cwd: string,
  path: string,
  // Tells whether the project has files in the folder.
  commit: string,
): Promise<string | undefined> {
  if (await git.isIgnored(cwd, path)) return;
  const rules = await git.excludeFile(cwd);
  // The worktrees of a project share this file.
  return alone("rules " + rules, async () => {
    const tracked = await trackedAt(git, cwd, commit);
    const rule = tracked.length ? "/" + path : whole;
    const lines = await linesOf(disk, rules);
    if (!applies(lines, rule)) await addRules(disk, rules, lines, [note, rule]);
    if (!(await git.isIgnored(cwd, path)))
      return `A rule of this project makes Git include ${path}, so the design would be in the pull request. Change this rule in .gitignore, then try again.`;
  });
}

// Makes Git ignore a folder that the project does not have, on this Mac only. Every worktree
// of the project shares the rule.
export async function hideFolder(
  { disk, git }: Files,
  cwd: string,
  name: string,
) {
  if (await git.isIgnored(cwd, name + "/file")) return;
  const rules = await git.excludeFile(cwd);
  await alone("rules " + rules, async () => {
    const rule = `/${name}/`;
    const lines = await linesOf(disk, rules);
    if (!lines.includes(rule))
      await addRules(disk, rules, lines, [
        "# Ducky added the next line, for the images of tests.",
        rule,
      ]);
  });
}

export type Spec = { text: string; version: string };

// Its text, or why Ducky cannot show it.
export async function readSpec(
  disk: Disk,
  worktree: string,
  path: string,
  // Who can write it again.
  writer = "the designer",
): Promise<Spec | { reason: string }> {
  const link = (name: string) => ({
    reason: `${name} is a link, and Ducky opens only a real file of the worktree. Ask ${writer} to write it there.`,
  });
  const file = await readReal(disk, worktree, folder, path, sizeLimit);
  if ("wrong" in file)
    switch (file.wrong) {
      case "folder-link":
        return link("The folder " + folder);
      case "link":
        return link(path);
      case "missing":
        return { reason: `The worktree has no file ${path}.` };
      case "not-file":
        return { reason: `${path} is not a file.` };
      case "large":
        return {
          reason: `${path} is larger than ${sizeLimit / 1024} KB. Ask ${writer} for a shorter one.`,
        };
      case "unreadable":
        return {
          reason: `Ducky could not read ${path}. Check its permissions on this Mac.`,
        };
    }
  const { bytes } = file;
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Handled with the text that no editor writes.
  }
  if (text === undefined || text.includes("\0"))
    return { reason: `${path} is not a text file.` };
  if (!text.trim()) return { reason: `${path} is empty.` };
  return { text, version: createHash("sha256").update(bytes).digest("hex") };
}

// Whether a setup may have made it, because the main checkout has it too.
async function isUsual(
  disk: Disk,
  worktree: string,
  main: string,
  name: string,
) {
  try {
    const paths = await Promise.all(
      [worktree, main].map((folder) => disk.real(join(folder, name))),
    );
    const [here, there] = await Promise.all(
      paths.map((path) => infoOf(disk, path)),
    );
    if (here.kind === "folder") return there.kind === "folder";
    if (
      here.kind !== "file" ||
      there.kind !== "file" ||
      here.size !== there.size
    )
      return false;
    if (here.size > compareLimit) return true;
    const [mine, other] = await Promise.all(
      paths.map((path) => disk.read(path)),
    );
    return mine.bytes.equals(other.bytes);
  } catch {
    return false;
  }
}

// The other files that Git ignores, so nothing else shows them. A folder outside that of
// the design counts as one, because it can have thousands of files.
export async function hiddenFiles(
  { disk, git }: Files,
  worktree: string,
  path: string,
  main: string,
) {
  const shown = (names: string[]) =>
    names.filter((name) => basename(name) !== ".DS_Store");
  const [beside, elsewhere] = await Promise.all([
    git.ignoredIn(worktree, folder).then(shown),
    git.ignoredOutside(worktree, folder).then(shown),
  ]);
  const usual = await Promise.all(
    elsewhere.map((name) => isUsual(disk, worktree, main, name)),
  );
  return [
    ...beside.filter((name) => name !== path),
    ...elsewhere.filter((_, n) => !usual[n]),
  ];
}
