import {
  codeName,
  codeOf,
  crashesOf,
  services,
  tasksIn,
  tasksOf,
} from "../../services/index.ts";
import { none } from "../../services/none/index.ts";
import { repositoryAt, repositoryOf } from "../../shared/links.ts";
import { issue } from "../../shared/schema/issues.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import {
  type Pausable,
  type ProjectServices,
} from "../../shared/schema/services.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type TaskSource } from "../../shared/schema/tasks.ts";
import { isRepositoryList } from "../../shared/tasks.ts";
import { adapters } from "../adapters.ts";
import { repository as followedFolder } from "../config.ts";
import { type Git } from "../git.ts";
import { Refusal } from "../refusal.ts";
import { type OpenSettings } from "../storage/settings.ts";
import { cached, quietly, type Late } from "./cache.ts";
import { Paused, createGate } from "./gate.ts";
import { createLimits } from "./limits.ts";
import { createPace } from "./pace.ts";
import { explain, type FailureLog, type Service } from "./problems.ts";
import {
  type CodeReads,
  type Home,
  type Open,
  type TasksReads,
  type Tools,
} from "./roles.ts";
import { type Read } from "./run.ts";

// What decides where the tasks, the code and the crashes of a project are read.
export type Used = Home & {
  services?: Pick<ProjectServices, "crashes"> &
    Partial<Pick<ProjectServices, "code" | "tasks">>;
};

export type AgentHints = {
  prNumbers: number[];
  prUrls: string[];
  branches: string[];
};

// The names of repositories and lists ignore case.
export const distinctBy = <T>(items: T[], keyOf: (item: T) => string) => {
  const found = new Map<string, T>();
  for (const item of items) {
    const key = keyOf(item).toLowerCase();
    if (!found.has(key)) found.set(key, item);
  }
  return [...found.values()];
};

export const distinct = (names: string[]) => distinctBy(names, (name) => name);

// How one repository, list or app was read.
export type State = {
  readAt?: string;
  problem?: string;
  // Nothing failed. The problem is only that there is more than Ducky reads.
  limited?: true;
};

export type States = Record<Pausable, Map<string, State>>;

export type Reading = { errors: Snapshot["errors"]; states: States };

export const kinds = issue.shape.kind.options;

// The name of the list that a problem is about, when it is the one of a repository.
export const listOf = ({ repository, tasks }: Home) =>
  isRepositoryList(tasks) ? repository : undefined;

export function createReads(
  read: Read,
  git: Pick<Git, "originUrl">,
  log: FailureLog | undefined,
  limits: ReturnType<typeof createLimits>,
  settings: OpenSettings,
) {
  const gate = createGate();
  const pace = createPace(limits);
  const reading = new Set<Promise<unknown>>();
  let landed = false;
  // An answer can also be wrong without a command that fails.
  const watchedBy =
    (service: Service) =>
    <Args extends unknown[], T>(
      name: string,
      load: (...args: Args) => Promise<T>,
    ) =>
    (...args: Args) => {
      const start = Date.now();
      const key = [name, ...args].join(" ");
      const value = load(...args);
      reading.add(value);
      value.then(
        () => {
          reading.delete(value);
          landed = true;
          log?.worked(service, key);
        },
        (error: unknown) => {
          reading.delete(value);
          log?.failed(service, key, error, Date.now() - start);
        },
      );
      return value;
    };
  // The repository of the checkout that Ducky follows.
  const repo = cached(async () => {
    const remote = await git.originUrl(followedFolder, 18_000);
    const found = repositoryAt(remote);
    if (!found)
      throw new Refusal(
        409,
        `The checkout that Ducky follows has no ${codeName()} origin.`,
      );
    return found;
  }, 60);
  let inFlight = 0;
  const linked =
    <T>(load: (key: string) => Promise<T>) =>
    async (key: string) => {
      inFlight++;
      try {
        return await load(key);
      } finally {
        inFlight--;
      }
    };
  const workspaceOf = (folder: string): Tools["workspace"] => ({
    get: () => settings.read().services?.[folder]?.workspace,
    save: (workspace) =>
      settings.change((now) => ({
        ...now,
        services: {
          ...now.services,
          [folder]: { ...now.services?.[folder], workspace },
        },
      })),
  });
  // The stores open after this.
  let written: Tools["written"] = () => [];
  const made = new Map(
    [...services, none].flatMap(({ folder, name }) => {
      const reads = adapters.get(folder)!.create?.({
        ...{ read, gate, pace, linked, watched: watchedBy(name) },
        followed: () => repo(quietly),
        written: () => written(),
        workspace: workspaceOf(folder),
      });
      return reads ? [[folder, reads] as const] : [];
    }),
  );
  // The reads of the role for one service.
  const readsOf = ({ folder }: { folder: string }): TasksReads =>
    made.get(folder)!.tasks!;
  const readsIn = (source: TaskSource) => readsOf(tasksIn(source));
  const readsFor = (id: string) => readsOf(tasksOf(id));
  const codeFor = (repository: string): CodeReads =>
    made.get(codeOf(repository).folder)!.code!;
  const codeAt = (url: string) => {
    const repository = repositoryOf(url);
    return repository === undefined ? undefined : codeFor(repository);
  };
  const isMerged = (url: string) => !!codeAt(url)?.isMerged(url);
  const crashesFor = (app: string) => made.get(crashesOf(app).folder)!.crashes!;
  // Says why an older answer is shown, once for each place.
  const lateIn =
    (
      errors: Snapshot["errors"],
      place: string,
      why: (error: unknown, readAt: number) => string,
    ): Late =>
    (error, readAt) => {
      errors[place] ??= why(error, readAt);
    };
  const lateTasks = (
    errors: Snapshot["errors"],
    source: { folder: string; errors: string },
    what?: string,
  ) =>
    lateIn(errors, source.errors, (error, readAt) =>
      readsOf(source).explain(error, what, readAt),
    );
  const latePulls = (errors: Snapshot["errors"], place: string, what: string) =>
    lateIn(errors, place, (error, readAt) =>
      explain(codeOf(what).name, error, { readAt, what }),
    );
  // What a page says of a failure. A pause is none.
  const failed = (service: Service, error: unknown, what?: string) =>
    error instanceof Paused ? undefined : explain(service, error, { what });
  const notMerged = (prs: Open[]) => prs.filter(({ pr }) => !isMerged(pr.url));
  // The open ones of everybody, from the list that the pages also use.
  const readOpenPRs = async (repository: string): Promise<PR[]> =>
    (await codeFor(repository).listPulls(repository)).map(({ pr }) => pr);
  return {
    // Waits for what is read in the background. Whether something new was read since
    // the last call, which an earlier refresh may not show.
    async arrived() {
      await Promise.allSettled(reading);
      const news = landed;
      landed = false;
      return news;
    },
    follow(read: Tools["written"]) {
      written = read;
    },
    inFlight: () => inFlight,
    written: () => written(),
    codeAt,
    codeFor,
    crashesFor,
    failed,
    gate,
    isMerged,
    lateIn,
    latePulls,
    lateTasks,
    made,
    notMerged,
    pace,
    readOpenPRs,
    readsFor,
    readsIn,
    readsOf,
    watchedBy,
  };
}

export type Reads = ReturnType<typeof createReads>;
