import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Pausable } from "../../shared/schema/services.ts";
import { roleNames } from "../../shared/services.ts";
import { listKey } from "../../shared/tasks.ts";
import { codeOf, tasksIn } from "../../services/index.ts";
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

type RepositoryIn = (args: string[]) => string | undefined;

type Services = Pick<DuckyProject, "services">[];

const keysOf = ({ services }: Services[number]) => {
  const { code, tasks } = services;
  const repository = code.repository.toLowerCase();
  return [
    { role: "code", key: repository, pausedAt: code.pausedAt },
    {
      role: "tasks",
      key: listKey({ repository, tasks: tasks.source }),
      pausedAt: tasks.pausedAt,
    },
  ] as const;
};

// Knows what the projects use, so that nothing else is read. Two projects can share a
// repository or a list, which is paused only once both paused it.
export function createGate() {
  // Undefined until the projects are known, and then everything can be read.
  let known: Map<string, boolean> | undefined;
  // The key of each list, the folder of its service, and whether it is read.
  let lists: { folder: string; key: string; isRead: boolean }[] = [];
  let repositories = new Set<string>();
  // The folders of the services whose code is read.
  let codes = new Set<string>();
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
      repositoryIn: RepositoryIn,
      holds: (repository: string) => boolean,
    ): Read =>
    async (command, args, ...more) => {
      const repository = repositoryIn(args);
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
      repositories = new Set(
        projects.flatMap(({ services: { code } }) =>
          codeOf(code.repository).none ? [] : code.repository.toLowerCase(),
        ),
      );
      codes = new Set(
        projects.flatMap(({ services: { code } }) =>
          code.pausedAt ? [] : codeOf(code.repository).folder,
        ),
      );
    },
    isPaused,
    holdsIssue,
    // The repositories of the projects, in lower case and in order, also the paused ones.
    repositories: () => [...repositories].sort(),
    // The keys of the lists of a service that are paused, or of the others.
    lists: (folder: string, paused: boolean) =>
      lists.flatMap((list) =>
        list.folder === folder && list.isRead !== paused ? list.key : [],
      ),
    // Whether a service can be asked for anything, such as who the owner is.
    reads: (folder: string) =>
      !known ||
      codes.has(folder) ||
      lists.some((list) => list.folder === folder && list.isRead),
    check(role: Pausable, key: string) {
      if (!uses(role, key) || isPaused(role, key)) throw new Paused(role);
    },
    // The commands about the code of a repository, and about its issues. `repositoryIn`
    // says which repository a command is about.
    forCode: (read: Read, repositoryIn: RepositoryIn) =>
      gated(read, "code", repositoryIn, (repository) =>
        isPaused("code", repository),
      ),
    forIssues: (read: Read, repositoryIn: RepositoryIn) =>
      gated(read, "tasks", repositoryIn, holdsIssue),
  };
}

export type Gate = ReturnType<typeof createGate>;
