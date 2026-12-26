import { createHash } from "node:crypto";
import { constants } from "node:fs";
import {
  appendFile,
  lstat,
  mkdir,
  open,
  readFile,
  stat,
  type FileHandle,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { execute, git, options } from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { alone } from "./worktrees.ts";

// The file of a design, in the worktree of its task.

const folder = "specs";

const sizeLimit = 64 * 1024;

const slugLimit = 60;

// Larger files with the same size are taken for the same one.
const compareLimit = 1024 * 1024;

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code;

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
async function trackedAt(cwd: string, commit: string) {
  const list = async (...args: string[]) =>
    (await git(cwd, "ls-tree", "-z", "--full-tree", ...args))
      .split("\0")
      .filter(Boolean);
  const found = (await list(commit)).flatMap((row) => {
    const [about, name] = row.split("\t");
    return name.toLowerCase() === folder ? [{ about, name }] : [];
  });
  if (found.some(({ about }) => about.split(" ")[1] !== "tree"))
    throw new Refusal(
      409,
      `This project has a file named ${folder}, where the folder of the design must be. Start without a design.`,
    );
  const names = await Promise.all(
    found.map(({ name }) => list("--name-only", `${commit}:${name}`)),
  );
  return names.flat();
}

// A name that the project does not use, with "/" between its parts.
export async function nameSpec(cwd: string, commit: string, title: string) {
  const taken = new Set(
    (await trackedAt(cwd, commit)).map((name) => name.toLowerCase()),
  );
  const slug = slugOf(title);
  let name = slug + ".md";
  for (let n = 2; taken.has(name); n++) name = `${slug}-${n}.md`;
  return folder + "/" + name;
}

// A name beside the design that nothing in its worktree has. `taken` are those of
// earlier opinions, which can still get their file.
export async function nameOpinion(
  worktree: string,
  design: string,
  taken: string[],
) {
  const start = design.replace(/\.md$/, "-opinion");
  const isFree = (path: string) =>
    !taken.includes(path) &&
    lstat(join(worktree, path)).then(
      () => false,
      (error) => {
        if (codeOf(error) === "ENOENT") return true;
        throw error;
      },
    );
  let path = start + ".md";
  for (let n = 2; !(await isFree(path)); n++) path = `${start}-${n}.md`;
  return path;
}

const isIgnored = (cwd: string, path: string) =>
  git(cwd, "check-ignore", "-q", "--no-index", path).then(
    () => true,
    (error) => {
      // Git has this code for a file that no rule ignores.
      if ((codeOf(error) as unknown) === 1) return false;
      throw error;
    },
  );

const note = "# Ducky added the next line, for the designs of tasks.";

const whole = `/${folder}/`;

const rulesOf = (cwd: string) =>
  git(
    cwd,
    ...["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"],
  );

const linesOf = async (rules: string) =>
  (
    await readFile(rules, "utf8").catch((error) => {
      if (codeOf(error) === "ENOENT") return "";
      throw error;
    })
  ).split(/\r?\n/);

async function addRules(rules: string, lines: string[], added: string[]) {
  await mkdir(dirname(rules), { recursive: true });
  // The file may not end with a new line.
  const start = lines.at(-1) ? "\n" : "";
  await appendFile(rules, start + added.join("\n") + "\n");
}

// The last rule wins, so an earlier one can be without effect.
const applies = (lines: string[], rule: string) =>
  lines.lastIndexOf(rule) > lines.lastIndexOf("!" + whole);

// The folder can get files of the project after Ducky hid all of it. Then only the files
// of these designs stay hidden. A rule that Ducky did not add stays.
export async function narrowRules(
  cwd: string,
  commit: string,
  designs: string[],
) {
  const rules = await rulesOf(cwd);
  await alone("rules " + rules, async () => {
    const lines = await linesOf(rules);
    const ours = lines[lines.lastIndexOf(whole) - 1] === note;
    if (!applies(lines, whole) || !ours) return;
    if (!(await trackedAt(cwd, commit)).length) return;
    const files = [...new Set(designs)].map((path) => "/" + path);
    await addRules(rules, lines, ["!" + whole, ...files]);
  });
}

// Makes Git ignore the file, on this Mac only. Answers why it does not.
export async function hideSpec(
  cwd: string,
  path: string,
  // Tells whether the project has files in the folder.
  commit: string,
): Promise<string | undefined> {
  if (await isIgnored(cwd, path)) return;
  const rules = await rulesOf(cwd);
  // The worktrees of a project share this file.
  return alone("rules " + rules, async () => {
    const tracked = await trackedAt(cwd, commit);
    const rule = tracked.length ? "/" + path : whole;
    const lines = await linesOf(rules);
    if (!applies(lines, rule)) await addRules(rules, lines, [note, rule]);
    if (!(await isIgnored(cwd, path)))
      return `A rule of this project makes Git include ${path}, so the design would be in the pull request. Change this rule in .gitignore, then try again.`;
  });
}

export type Spec = { text: string; version: string };

async function readAll(file: FileHandle) {
  // One byte more tells that there is more.
  const buffer = Buffer.alloc(sizeLimit + 1);
  let size = 0;
  while (size < buffer.length) {
    const { bytesRead } = await file.read(buffer, size, buffer.length - size);
    if (!bytesRead) break;
    size += bytesRead;
  }
  return buffer.subarray(0, size);
}

// An agent wrote this file, so nothing about it is sure. It can be a link to any other
// file of this Mac.
export async function readSpec(
  worktree: string,
  path: string,
  // Who can write it again.
  writer = "the designer",
): Promise<Spec | { reason: string }> {
  const link = (name: string) => ({
    reason: `${name} is a link, and Ducky opens only a real file of the worktree. Ask ${writer} to write it there.`,
  });
  let file: FileHandle | undefined;
  try {
    const parent = await lstat(join(worktree, folder));
    if (parent.isSymbolicLink()) return link("The folder " + folder);
    file = await open(
      join(worktree, path),
      // A pipe would wait for its other end.
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    if (!(await file.stat()).isFile())
      return { reason: `${path} is not a file.` };
    const bytes = await readAll(file);
    if (bytes.length > sizeLimit)
      return {
        reason: `${path} is larger than ${sizeLimit / 1024} KB. Ask ${writer} for a shorter one.`,
      };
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
  } catch (error) {
    const code = codeOf(error);
    if (code === "ENOENT" || code === "ENOTDIR")
      return { reason: `The worktree has no file ${path}.` };
    if (code === "ELOOP") return link(path);
    return {
      reason: `Ducky could not read ${path}. Check its permissions on this Mac.`,
    };
  } finally {
    await file?.close();
  }
}

// Whether a setup may have made it, because the main checkout has it too.
async function isUsual(worktree: string, main: string, name: string) {
  try {
    const paths = [join(worktree, name), join(main, name)];
    const [here, there] = await Promise.all(paths.map((path) => stat(path)));
    if (here.isDirectory()) return there.isDirectory();
    if (!here.isFile() || !there.isFile() || here.size !== there.size)
      return false;
    if (here.size > compareLimit) return true;
    const [mine, other] = await Promise.all(
      paths.map((path) => readFile(path)),
    );
    return mine.equals(other);
  } catch {
    return false;
  }
}

// The other files that Git ignores, so nothing else shows them. A folder outside that of
// the design counts as one, because it can have thousands of files.
export async function hiddenFiles(
  worktree: string,
  path: string,
  main: string,
) {
  const list = async (...args: string[]) =>
    (
      await git(
        worktree,
        ...["ls-files", "--others", "--ignored", "--exclude-standard", "-z"],
        ...args,
      )
    )
      .split("\0")
      .filter((name) => name && basename(name) !== ".DS_Store");
  const [beside, elsewhere] = await Promise.all([
    list("--", folder),
    list("--directory", "--no-empty-directory", "--", ".", `:!${folder}`),
  ]);
  const usual = await Promise.all(
    elsewhere.map((name) => isUsual(worktree, main, name)),
  );
  return [
    ...beside.filter((name) => name !== path),
    ...elsewhere.filter((_, n) => !usual[n]),
  ];
}

// The files with changes that are in no commit. Git shows no file that it ignores.
export async function changedFiles(worktree: string) {
  const { stdout } = await execute(
    "git",
    [
      ...["--no-optional-locks", "status", "--porcelain", "-z"],
      ...["--no-renames", "--untracked-files=all"],
    ],
    { ...options, cwd: worktree },
  );
  return stdout
    .split("\0")
    .filter(Boolean)
    .map((row) => row.slice(3));
}
