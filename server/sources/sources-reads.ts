import { timed } from "../refresh-log.ts";
import {
  checkRead,
  clicked,
  clickWait,
  why,
  type RefreshName,
} from "../refreshes.ts";
import { codeOf, services, tasksIn, tasksOf } from "../../services/index.ts";
import { none } from "../../services/none/index.ts";
import { repositoryOf } from "../../shared/links.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import {
  type Pausable,
  type ProjectServices,
} from "../../shared/schema/services.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type TaskSource } from "../../shared/schema/tasks.ts";
import { type Written } from "../../shared/schema/written.ts";
import { isRepositoryList } from "../../shared/tasks.ts";
import { adapters } from "../adapters.ts";
import { type OpenSettings } from "../storage/settings.ts";
import { type Late } from "./cache.ts";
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

// What decides where the tasks and the code of a project are read.
export type Used = Home & {
  services?: Partial<Pick<ProjectServices, "code" | "tasks">>;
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

// How one repository or list was read.
export type State = {
  readAt?: string;
  problem?: string;
  // Nothing failed. The problem is only that there is more than Ducky reads.
  limited?: true;
};

export type States = Record<Pausable, Map<string, State>>;

export type Reading = { errors: Snapshot["errors"]; states: States };

// The name of the list that a problem is about, when it is the one of a repository.
export const listOf = ({ repository, tasks }: Home) =>
  isRepositoryList(tasks) ? repository : undefined;

// The reads that are about pull requests. The others are about tasks.
const ofPulls = [
  ...["pulls", "assigned pull", "findings", "health", "merged", "changes"],
  "login",
];

export function createReads(
  read: Read,
  log: FailureLog | undefined,
  limits: ReturnType<typeof createLimits>,
  settings: OpenSettings,
) {
  const gate = createGate();
  const pace = createPace(limits);
  // The reads that run, and the answers that came, each by the refresh that started it.
  const reading = new Map<Promise<unknown>, string>();
  const landed = new Set<string>();
  const startedBy = () => {
    const reason = why.getStore();
    return reason?.kind === "refresh" ? reason.name : "";
  };
  // An answer can also be wrong without a command that fails.
  const watchedBy =
    (service: Service) =>
    <Args extends unknown[], T>(
      name: string,
      load: (...args: Args) => Promise<T>,
    ) =>
    (...args: Args) => {
      const start = Date.now();
      const click = clicked();
      const slow =
        click &&
        setTimeout(() => click.unanswered.add(service), clickWait).unref();
      const key = [name, ...args].join(" ");
      const part = ofPulls.includes(name) ? "pull requests" : "tasks";
      // A list is named by its repository, or by the project that has it.
      const [about] = args as unknown[];
      checkRead(
        `${service} ${name}`,
        typeof about === "string"
          ? about
          : (about as Partial<Home> | undefined)?.repository,
      );
      const value = timed(part, () => load(...args));
      const by = startedBy();
      reading.set(value, by);
      value.then(
        () => {
          clearTimeout(slow);
          reading.delete(value);
          landed.add(by);
          log?.worked(service, key);
        },
        (error: unknown) => {
          clearTimeout(slow);
          reading.delete(value);
          log?.failed(service, key, error, Date.now() - start);
        },
      );
      return value;
    };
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
  let work: (id: string) => Written | undefined = () => undefined;
  let lists: Tools["lists"] = {
    get: () => undefined,
    kept: () => undefined,
    keep() {},
    closedSince: () => new Set(),
    whyRefused: async () => undefined,
  };
  const made = new Map(
    [...services, none].flatMap(({ folder, name }) => {
      const reads = adapters.get(folder)!.create?.({
        ...{ read, gate, pace, linked, watched: watchedBy(name) },
        repositories: gate.repositories,
        written: () => written(),
        lists: {
          get: (id) => lists.get(id),
          kept: (id) => lists.kept(id),
          keep: (id, value) => lists.keep(id, value),
          closedSince: (time) => lists.closedSince(time),
          whyRefused: (command) => lists.whyRefused(command),
        },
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
    // Waits for what one refresh still reads in the background, or all of them. Whether
    // something new was read for it since the last call, which an earlier answer may not
    // show.
    async arrived(name?: RefreshName) {
      const own = (by: string) => !name || by === name;
      await Promise.allSettled(
        [...reading].flatMap(([read, by]) => (own(by) ? [read] : [])),
      );
      const news = [...landed].filter(own);
      news.forEach((by) => landed.delete(by));
      return news.length > 0;
    },
    follow(works: { get: typeof work; list: Tools["written"] }) {
      written = works.list;
      work = works.get;
    },
    followLists: (own: Tools["lists"]) => void (lists = own),
    inFlight: () => inFlight,
    work: (id: string) => work(id),
    codeAt,
    codeFor,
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
