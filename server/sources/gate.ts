import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Pausable } from "../../shared/schema/services.ts";
import { roleNames } from "../../shared/services.ts";
import { listKey } from "../../shared/tasks.ts";
import { tasksIn } from "../../services/index.ts";
import { Refusal } from "../refusal.ts";
import { type Read } from "./run.ts";

// The owner paused this service, or no project uses it. That is no failure, so the last
// answer stays good and the next call after the pause reads at once.
export class Paused extends Refusal {
  constructor(role: Pausable) {
    super(
      502,
      `${roleNames[role]} ${role === "code" ? "is" : "are"} paused. Open the services of the project to turn ${role === "code" ? "it" : "them"} on.`,
    );
  }
}

// For something that can stay unknown while its service is paused.
export function unlessPaused(error: unknown) {
  if (!(error instanceof Paused)) throw error;
  return undefined;
}

type Services = Pick<DuckyProject, "services">[];

const keysOf = ({ services }: Services[number]) => {
  const { code, crashes, tasks } = services;
  const repository = code.repository.toLowerCase();
  return [
    { role: "code", key: repository, pausedAt: code.pausedAt },
    {
      role: "tasks",
      key: listKey({ repository, tasks: tasks.source }),
      pausedAt: tasks.pausedAt,
    },
    ...(crashes
      ? [
          {
            role: "crashes",
            key: crashes.app.toLowerCase(),
            pausedAt: crashes.pausedAt,
          } as const,
        ]
      : []),
  ] as const;
};

// The repository that a command of gh is about.
export function repositoryIn(args: string[]) {
  const variable = (name: string) =>
    args.find((arg) => arg.startsWith(name + "="))?.slice(name.length + 1);
  const owner = variable("owner");
  if (owner) return `${owner}/${variable("name")}`.toLowerCase();
  const flag = args.indexOf("--repo");
  if (flag >= 0) return args[flag + 1].toLowerCase();
  for (const arg of args) {
    const found = arg.match(
      /^(?:repos\/|https:\/\/github\.com\/)([\w.-]+\/[\w.-]+)/,
    );
    if (found) return found[1].toLowerCase();
  }
}

// Knows what the projects use, so that nothing else is read. Two projects can share a
// repository, a list or an app, which is paused only once both paused it.
export function createGate() {
  // Undefined until the projects are known, and then everything can be read.
  let known: Map<string, boolean> | undefined;
  // The key of each list, the folder of its service, and whether it is read.
  let lists: { folder: string; key: string; isRead: boolean }[] = [];
  let readsCode = false;
  const nameOf = (role: Pausable, key: string) =>
    `${role} ${key.toLowerCase()}`;
  const isPaused = (role: Pausable, key: string) =>
    known?.get(nameOf(role, key)) === false;
  const uses = (role: Pausable, key: string) =>
    !known || known.has(nameOf(role, key));
  // An issue can be in a repository that is no task list, where its code decides.
  const holdsIssue = (repository: string) =>
    isPaused("tasks", repository) ||
    (!uses("tasks", repository) && isPaused("code", repository));
  const gated =
    (
      read: Read,
      role: Pausable,
      holds: (repository: string) => boolean,
    ): Read =>
    async (command, args, ...more) => {
      const repository = command === "gh" && repositoryIn(args);
      if (repository && holds(repository)) throw new Paused(role);
      return read(command, args, ...more);
    };
  return {
    // The projects in Ducky, after each change.
    follow(projects: Services) {
      known = new Map();
      for (const project of projects)
        for (const { role, key, pausedAt } of keysOf(project)) {
          const name = nameOf(role, key);
          known.set(name, known.get(name) || !pausedAt);
        }
      lists = projects.flatMap(({ services: { code, tasks } }) => {
        const home = { repository: code.repository, tasks: tasks.source };
        const key = listKey(home);
        const { folder } = tasksIn(tasks.source);
        return { folder, key, isRead: !isPaused("tasks", key) };
      });
      readsCode = projects.some(({ services }) => !services.code.pausedAt);
    },
    isPaused,
    holdsIssue,
    // The keys of the lists of a service that are paused, or of the others.
    lists: (folder: string, paused: boolean) =>
      lists.flatMap((list) =>
        list.folder === folder && list.isRead !== paused ? list.key : [],
      ),
    // Whether a service can be asked for anything, such as who the owner is.
    reads: (folder: string) =>
      !known ||
      (folder === "github" && readsCode) ||
      lists.some((list) => list.folder === folder && list.isRead),
    check(role: Pausable, key: string) {
      if (!uses(role, key) || isPaused(role, key)) throw new Paused(role);
    },
    // The commands about the code of a repository, and about its issues.
    forCode: (read: Read) =>
      gated(read, "code", (repository) => isPaused("code", repository)),
    forIssues: (read: Read) => gated(read, "tasks", holdsIssue),
  };
}

export type Gate = ReturnType<typeof createGate>;
