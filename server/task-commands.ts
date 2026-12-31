import { homedir } from "node:os";
import { dirname, isAbsolute, join, sep } from "node:path";
import {
  commandsRequest,
  tryRequest,
  type Tried,
} from "../shared/schema/task-commands.ts";
import { tasksIn } from "../services/index.ts";
import { type Disk } from "./computers/disk.ts";
import { rootsOf } from "./located.ts";
import { computerOf } from "../shared/places.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { OwnedFailure } from "./sources/owner-command.ts";
import { type Stores } from "./storage/index.ts";

// The commands of the owner that read a task list and mark a task as done. Only the page on
// the computer of Ducky shows, tries or saves them, because they run with the rights of the
// owner.

export const inProject =
  "This command names a file of a project, which a bot or a pull request can change. Copy the program out of the project first.";

const unconfirmed = "Confirm that you read the commands first.";
const changed = "These commands changed. Open the form again.";
const noId = "Mark as done must use `$1`, the ID of the task.";

const isIn = (folder: string, path: string) =>
  path === folder || path.startsWith(folder.replace(/\/+$/, "") + sep);

// The path with its links followed, as far as something is there.
async function realOf(disk: Pick<Disk, "real">, path: string) {
  let rest = "";
  for (let at = path; ; at = dirname(at)) {
    const found = await disk.real(at).catch(() => undefined);
    if (found !== undefined) return join(found, rest);
    if (dirname(at) === at) return path;
    rest = join(at.slice(dirname(at).length), rest);
  }
}

// Where Git keeps a worktree, when this folder is one. It is inside of the main checkout.
async function gitOf(disk: Pick<Disk, "read" | "real">, folder: string) {
  const text = await disk
    .read(join(folder, ".git"), { limit: 4096 })
    .then(({ bytes }) => bytes.toString())
    .catch(() => "");
  const named = /^gitdir: (.+)$/m.exec(text)?.[1].trim();
  if (named === undefined) return;
  return realOf(disk, isAbsolute(named) ? named : join(folder, named));
}

const above = (path: string): string[] =>
  dirname(path) === path ? [path] : [path, ...above(dirname(path))];

// Whether a command names a file inside one of these folders, or inside a worktree of one.
export async function namesFileOf(
  disk: Pick<Disk, "read" | "real">,
  roots: string[],
  command: string,
  home = homedir(),
) {
  const folders = await Promise.all(roots.map((root) => realOf(disk, root)));
  // The main checkout of a project can be a worktree itself.
  const kept = await Promise.all(folders.map((f) => gitOf(disk, f)));
  const owned = [
    ...folders,
    ...kept.flatMap((git) => git?.replace(/\/worktrees\/[^/]+$/, "") ?? []),
  ];
  const isOwned = (path: string) => owned.some((folder) => isIn(folder, path));
  const inHome = (word: string) =>
    word.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
  // A folder with a space in its name is in more than one word.
  const plain = command
    .replace(/["'\\]/g, "")
    .replace(/(?<![^\s=:;|&()<>])(?:~|\$HOME|\$\{HOME\})(?=\/)/g, home);
  if ([...roots, ...owned].some((folder) => plain.includes(folder + "/")))
    return true;
  // As the shell joins them, then the parts of a text that another shell reads.
  const words = [
    ...(
      command.match(/(?:\\.|"[^"]*"|'[^']*'|[^\s"'`;|&()<>=\\])+/g) ?? []
    ).map((word) => word.replace(/["'\\]/g, "")),
    ...command.split(/[\s"'`;|&()<>=]+/),
  ]
    .flatMap((word) =>
      /^-[A-Za-z]./.test(word) ? [word, word.slice(2)] : word,
    )
    .filter(Boolean)
    .map(inHome);
  // The command starts in the home folder, and can go to each folder that it names.
  const places = new Set([home]);
  for (const word of new Set(words))
    for (const place of isAbsolute(word) ? [home] : [...places]) {
      // As the shell reads it: a part ".." goes up from where a link leads.
      const at = isAbsolute(word) ? word : `${place}/${word}`;
      const isThere = await disk.real(at).then(
        () => true,
        () => false,
      );
      // A word can be anything, but a path can get its file later.
      if (!isThere && !word.includes("/")) continue;
      const path = await realOf(disk, at);
      if (isOwned(path)) return true;
      for (const folder of above(path)) {
        const git = await gitOf(disk, folder);
        if (git && isOwned(git)) return true;
      }
      if (isThere) places.add(path);
    }
  return false;
}

export function createTaskCommands(
  services: Services,
  {
    projects,
    taskCommands: store,
    taskEnds,
  }: Pick<Stores, "projects" | "taskCommands" | "taskEnds">,
) {
  let trying = false;
  async function whyRefused(command: string) {
    const known = [
      ...projects.enabled(),
      ...projects.list().flatMap((p) => rootsOf(projects, p)),
    ];
    // The commands run here, so the folders of the other computers do not count.
    const roots = [...new Set(known)].filter((root) => !computerOf(root));
    return (await namesFileOf(services.disk, roots, command))
      ? inProject
      : undefined;
  }
  services.followLists({
    get: store.get,
    kept: store.kept,
    keep: store.keep,
    closedSince: taskEnds.closedSince,
    whyRefused,
  });

  // What is wrong with a request that its schema refused.
  const whyWrong = (value: unknown, text: string) =>
    refuse(
      400,
      (value as { confirmed?: unknown } | undefined)?.confirmed === true
        ? text
        : unconfirmed,
    );
  return {
    show(id: string | null): Answer {
      const found = id ? store.get(id) : undefined;
      return found ? ok(found) : refuse(404, "These commands are not there.");
    },
    // Runs the first command once, and keeps nothing of it.
    async try(value: unknown): Promise<Answer> {
      const { data } = tryRequest.safeParse(value);
      if (!data)
        return whyWrong(value, "Write the command that lists the tasks.");
      if (trying) return refuse(409, "A command is being tried.");
      trying = true;
      try {
        const why = await whyRefused(data.list);
        if (why) return refuse(400, why);
        const { rows, skipped } = await services.tryList(data.list);
        const tried: Tried = {
          ...{ tasks: rows.slice(0, 5), count: rows.length, skipped },
        };
        return ok(tried);
      } catch (error) {
        return refuse(
          409,
          error instanceof OwnedFailure
            ? error.reason
            : "Ducky could not run the command.",
        );
      } finally {
        trying = false;
      }
    },
    async save(value: unknown): Promise<Answer> {
      const { data } = commandsRequest.safeParse(value);
      if (!data)
        return whyWrong(
          value,
          "Write a name and the command that lists the tasks.",
        );
      if (data.done !== undefined && !/\$(?:1(?!\d)|\{1\})/.test(data.done))
        return refuse(400, noId);
      for (const command of [data.list, data.done]) {
        const why = command && (await whyRefused(command));
        if (why) return refuse(400, why);
      }
      const saved = store.save(data);
      if (!saved) return refuse(409, changed);
      const { id, revision } = saved;
      const user = projects
        .list()
        .find(
          ({ services: { tasks }, tasks: source }) =>
            tasksIn(source).commands && source.id === id && !tasks.pausedAt,
        );
      // Its answer is for the next page, which also says what failed.
      if (user) services.checkTasks(user).catch(() => {});
      return ok({ id, revision });
    },
  };
}
