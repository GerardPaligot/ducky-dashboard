import { toTask } from "../../shared/written.ts";
import { z } from "zod";
import {
  codeName,
  codeOf,
  codeServices,
  crashesOf,
  everyTasks,
  services,
  tasksIn,
  tasksOf,
} from "../../services/index.ts";
import { none } from "../../services/none/index.ts";
import {
  isAt,
  numberOf,
  repositoryAt,
  repositoryOf,
  taskPRs,
} from "../../shared/links.ts";
import { type Health } from "../../shared/schema/health.ts";
import { issue } from "../../shared/schema/issues.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import {
  type Pausable,
  type ProjectServices,
} from "../../shared/schema/services.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  taskId,
  type Task,
  type TaskSource,
} from "../../shared/schema/tasks.ts";
import { hasEveryPull, isRepositoryList, listKey } from "../../shared/tasks.ts";
import { adapters } from "../adapters.ts";
import { repository as followedFolder } from "../config.ts";
import { type Git } from "../git.ts";
import { Refusal } from "../refusal.ts";
import { openSettings, type OpenSettings } from "../storage/settings.ts";
import { byKey, cached, keeps, quietly, type Late } from "./cache.ts";
import { Paused, createGate } from "./gate.ts";
import { createLimits } from "./limits.ts";
import { createPace } from "./pace.ts";
import { explain, type FailureLog, type Service } from "./problems.ts";
import {
  Withheld,
  wrote,
  type CodeReads,
  type Home,
  type Kept,
  type Linked,
  type Listed,
  type Open,
  type TasksReads,
  type Tools,
} from "./roles.ts";
import { type Read } from "./run.ts";

// What the rest of Ducky asks about one repository. Those that are missing here take an
// address, or are only for this file.
const repositoryReads = [
  "mergePull",
  "pullsReadAt",
  "readAssignedPR",
  "readBranch",
  "readBranchPRs",
  "readChangedFiles",
  "readCommenter",
  "readFindings",
  "readHealth",
  "readMerge",
  "readMergeFacts",
  "readMergedFiles",
  "readMergedTimes",
  "readOpenPR",
  "readOutcomes",
  "readPublished",
  "rerunChecks",
  "wrotePull",
] as const satisfies (keyof CodeReads)[];

type RepositoryRead = (typeof repositoryReads)[number];

// What decides where the tasks, the code and the crashes of a project are read.
type Used = Home & {
  services?: Pick<ProjectServices, "crashes"> &
    Partial<Pick<ProjectServices, "code" | "tasks">>;
};

export type AgentHints = {
  prNumbers: number[];
  prUrls: string[];
  branches: string[];
};

// The names of repositories and lists ignore case.
const distinctBy = <T>(items: T[], keyOf: (item: T) => string) => {
  const found = new Map<string, T>();
  for (const item of items) {
    const key = keyOf(item).toLowerCase();
    if (!found.has(key)) found.set(key, item);
  }
  return [...found.values()];
};

const distinct = (names: string[]) => distinctBy(names, (name) => name);

// How one repository, list or app was read.
export type State = {
  readAt?: string;
  problem?: string;
  // Nothing failed. The problem is only that there is more than Ducky reads.
  limited?: true;
};

export type States = Record<Pausable, Map<string, State>>;

export type KeptAnswer = {
  name: string;
  key: string;
  // Absent when nothing was read since Ducky started.
  readAt?: number;
  value?: unknown;
};

type Reading = { errors: Snapshot["errors"]; states: States };

const kinds = issue.shape.kind.options;

// The name of the list that a problem is about, when it is the one of a repository.
const listOf = ({ repository, tasks }: Home) =>
  isRepositoryList(tasks) ? repository : undefined;

export function createSources(
  read: Read,
  git: Pick<Git, "originUrl">,
  log?: FailureLog,
  limits = createLimits(),
  settings: OpenSettings = openSettings(),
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
  // The same function of the service that has the repository, which comes first.
  const byRepository = <Name extends RepositoryRead>(name: Name) =>
    ((repository: string, ...more: unknown[]) =>
      (codeFor(repository)[name] as (...all: unknown[]) => unknown)(
        repository,
        ...more,
      )) as CodeReads[Name];
  const codeAt = (url: string) => {
    const repository = repositoryOf(url);
    return repository === undefined ? undefined : codeFor(repository);
  };
  const isMerged = (url: string) => !!codeAt(url)?.isMerged(url);
  const crashesFor = (app: string) => made.get(crashesOf(app).folder)!.crashes!;
  const taskStates = byKey(
    (id: string) => {
      const service = tasksOf(id);
      return watchedBy(service.name)("task state", readsOf(service).state)(id);
    },
    (task) => (task?.state === "complete" ? 300 : 60),
    undefined,
    1024,
  );
  // The key is the app, a space and the kind of its reports.
  const crashReports = byKey((key: string) => {
    const [app, kind] = key.split(" ");
    const load = async () => {
      gate.check("crashes", app);
      return crashesFor(app).reports(app, issue.shape.kind.parse(kind));
    };
    return watchedBy(crashesOf(app).name)("reports " + key, load)();
  }, 900);
  // One sample of each report, by its app and its ID.
  const samples = byKey(
    async (key: string) => {
      const [app, id] = key.split(" ");
      gate.check("crashes", app);
      const found = kinds
        .flatMap((kind) => crashReports.peek(app + " " + kind) ?? [])
        .find((report) => report.id === id);
      if (!found) throw Error("Unknown issue");
      return crashesFor(app).trace(found);
    },
    300,
    undefined,
    64,
  );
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
  // Adds the related tasks, and keeps the order.
  async function relate(
    listed: Listed[],
    options: Parameters<NonNullable<TasksReads["relate"]>>[1],
  ): Promise<Task[]> {
    const found = new Map(listed.map(({ task }) => [task, task]));
    await Promise.all(
      everyTasks().map(async (service) => {
        const own = listed.filter(({ task }) => service.owns(task.id));
        const tasks = own.length
          ? await readsOf(service).relate?.(own, options)
          : undefined;
        tasks?.forEach((task, i) => found.set(own[i].task, task));
      }),
    );
    return [...found.values()];
  }
  // The limits are shared, so a second service does not double the calls.
  async function withLinked(
    rows: Task[],
    candidates: string[],
    // By the name of the service in a project. One that is absent cannot be asked.
    beside: Map<string, Linked>,
    errors: Snapshot["errors"],
    older: boolean,
    // Those of a project whose tasks are paused, so they are not asked for.
    resting?: Set<string>,
  ) {
    const known = new Set(rows.map((t) => t.id));
    const ids = [...new Set(candidates)]
      .filter(
        (id) =>
          taskId.safeParse(id).success &&
          !known.has(id) &&
          beside.has(tasksOf(id).tracker),
      )
      .slice(0, 64);
    // Limit each refresh even if lookups finish while other tabs are polling.
    let available = 8 - inFlight;
    const withheld = new Map<string, string>();
    const problems = new Map<string, unknown>();
    const extra = await Promise.all(
      ids.map((id) => {
        const service = tasksOf(id);
        const { due, peek, read } = beside.get(service.tracker)!;
        if (resting?.has(id) || (due(id, older) && available-- <= 0))
          return older ? peek(id) : undefined;
        return read(id, older ? lateTasks(errors, service) : undefined).catch(
          (error: unknown) => {
            if (error instanceof Withheld)
              withheld.set(service.tracker, error.message);
            else if (!(error instanceof Paused && older))
              problems.set(service.tracker, error);
          },
        );
      }),
    );
    for (const [tracker, error] of problems) {
      const service = tasksIn({ tracker });
      errors[service.errors] ??=
        "Some linked tasks could not be loaded. " +
        readsOf(service).explain(error);
    }
    for (const [tracker, message] of withheld)
      errors[tasksIn({ tracker }).errors] = message;
    const all = [
      ...rows,
      ...(await relate(
        extra.filter((x) => !!x),
        { older, others: rows, isHeld: (id) => !!resting?.has(id) },
      )),
    ];
    return {
      tasks: all.filter((task) => !withheld.has(tasksOf(task.id).tracker)),
      withheld: [...withheld.keys()],
    };
  }
  const readTaskDetail = (
    id: string,
    repository?: string,
    // Where to look for a task that the list of its project does not hold.
    tasks?: TaskSource,
  ) => readsFor(id).detail(id, { repository, tasks });
  // `fresh` is for a decision that must not rest on an old answer.
  function readTaskState(id: string, fresh = false) {
    if (fresh) taskStates.forget(id);
    return taskStates(id);
  }
  const stateOf = async (repository: string, number: number) =>
    (
      await codeFor(repository).readOutcomes(repository, [number]).get(number)!
    ).at(0)?.state;
  // A link to a pull request that was merged or closed says nothing about the
  // work that is left. One that cannot be read may be open.
  async function withoutClosedPRs(tasks: Task[], prs: Pick<PR, "url">[]) {
    const listed = new Set(prs.map((pr) => pr.url.toLowerCase()));
    const urls = tasks
      .flatMap((task) => (task.completed ? [] : (task.prUrls ?? [])))
      .filter((url) => !listed.has(url));
    const closed = new Set<string>();
    const open = new Set(listed);
    // All at once, so that they share a call.
    await Promise.all(
      [...new Set(urls)].slice(0, 64).map(async (url) => {
        const state = isMerged(url)
          ? "MERGED"
          : await stateOf(repositoryOf(url)!, numberOf(url)).catch(
              () => undefined,
            );
        if (state === "MERGED" || state === "CLOSED") closed.add(url);
        else if (state) open.add(url);
      }),
    );
    return tasks.map((task) => {
      if (task.completed || !task.prUrls?.length) return task;
      const prUrls = task.prUrls.filter((url) => !closed.has(url));
      const prsUnchecked =
        (prUrls.length > 0 && !prUrls.some((url) => open.has(url))) ||
        undefined;
      return { ...task, prUrls, prsUnchecked };
    });
  }
  async function readTaskPRs(
    task: Task,
    repository: string,
    prs: PR[],
    selected?: number,
  ): Promise<{ prs: PR[]; partial: boolean; problem?: string }> {
    if (!codeOf(repository).isRepository(repository))
      return { prs: [], partial: false };
    const linked = selected
      ? []
      : taskPRs(task.id, { tasks: [task], prs }).filter((pr) =>
          isAt(pr, repository),
        );
    const missing = selected
      ? [selected]
      : (task.prUrls ?? [])
          .filter((url) => repositoryOf(url) === repository.toLowerCase())
          .map(numberOf)
          .filter((number) => !linked.some((pr) => pr.number === number))
          .slice(0, 4);
    const results = await Promise.allSettled(
      missing.map((number) =>
        codeFor(repository).readOpenPR(repository, number),
      ),
    );
    for (const result of results)
      if (result.status === "fulfilled" && result.value)
        linked.push(result.value);
    const failed = results.find((result) => result.status === "rejected");
    return {
      ...(failed && {
        problem: explain(codeOf(repository).name, failed.reason),
      }),
      prs: taskPRs(task.id, { tasks: [task], prs: linked }),
      partial: !!failed,
    };
  }
  // Reads one repository, list or app of a role. What does not work goes in `errors`, and
  // in the state that its projects show.
  async function follow<T>(
    { errors, states }: Reading,
    role: Pausable,
    key: string,
    readAt: () => number | undefined,
    load: (own: Snapshot["errors"], state: State) => Promise<T>,
  ): Promise<T> {
    const own: Snapshot["errors"] = {};
    const state: State = {};
    const value = await load(own, state);
    const at = readAt();
    states[role].set(key.toLowerCase(), {
      ...state,
      readAt: at === undefined ? undefined : new Date(at).toISOString(),
      problem: Object.values(own)[0],
    });
    for (const [place, problem] of Object.entries(own))
      errors[place] ??= problem;
    return value;
  }
  const notMerged = (prs: Open[]) => prs.filter(({ pr }) => !isMerged(pr.url));
  // The open ones of everybody, from the list that the pages also use.
  const readOpenPRs = async (repository: string): Promise<PR[]> =>
    (await codeFor(repository).listPulls(repository)).map(({ pr }) => pr);
  // One repository that fails hides only its own pull requests.
  const readPersonalPRs = async (repositories: string[], reading: Reading) => {
    const lists = await Promise.all(
      repositories.map((repository) => {
        const { errors: place, name } = codeOf(repository);
        const reads = codeFor(repository);
        return follow(
          ...([reading, "code", repository] as const),
          () => reads.pullsReadAt(repository),
          (own) =>
            reads.listPulls(repository, latePulls(own, place, repository)).then(
              (found) =>
                notMerged(found)
                  .filter((p) => p.authored || p.pr.reviewRequestedFromMe)
                  .map(({ pr, authored }) => ({ ...pr, mine: authored })),
              (error: unknown) => {
                own[place] = failed(name, error, repository);
                return [];
              },
            ),
        );
      }),
    );
    return lists.flat();
  };
  async function readHealths(
    repositories: string[],
    errors: Snapshot["errors"],
  ): Promise<Health[]> {
    const found = await Promise.all(
      repositories.map(async (repository) => {
        const { isRepository, name } = codeOf(repository);
        if (!isRepository(repository)) return;
        const older: Pick<Health, "late"> = {};
        const now = await codeFor(repository)
          .readHealth(repository, () => (older.late = true))
          .catch((error: unknown) => {
            const problem = failed(name, error);
            if (problem)
              errors.health ??=
                `Ducky could not read the checks of the default branch of ${repository}. ` +
                problem;
            return undefined;
          });
        return now && { ...now, ...older };
      }),
    );
    return found.filter((h) => !!h);
  }
  // The list of one project. Undefined when it cannot be read.
  const readList = (home: Home, reading: Reading) => {
    const service = tasksIn(home.tasks);
    const reads = readsOf(service);
    const place = service.errors;
    const key = listKey(home);
    const what = listOf(home);
    return follow(
      ...([reading, "tasks", key] as const),
      () => reads.readAt(home),
      async (own, state) => {
        try {
          const { missing, ...list } = await reads.own(
            home,
            lateTasks(own, service, what),
          );
          if (missing && !own[place]) {
            own[place] = missing.text;
            state.limited = missing.limited;
          }
          return { key, ...list };
        } catch (error) {
          if (!(error instanceof Paused))
            own[place] = reads.explain(error, what);
          if (error instanceof Withheld) return error;
        }
      },
    );
  };
  // The lists of the projects that use this service. Undefined when one of them has a task
  // that hides them all.
  async function readLists(
    service: { errors: string; tracker: string },
    projects: Used[],
    reading: Reading,
  ) {
    const homes = distinctBy(
      projects.filter((p) => p.tasks.tracker === service.tracker),
      (home) => listKey(home) + " " + home.repository,
    );
    const found = [];
    for (const list of await Promise.all(
      homes.map((home) => readList(home, reading)),
    ))
      if (list instanceof Withheld) {
        reading.errors[service.errors] = list.message;
        return;
      } else if (list) found.push(list);
    return found;
  }
  const readApp = (app: string, reading: Reading) => {
    const { errors: place } = crashesOf(app);
    const { explain } = crashesFor(app);
    return follow(
      ...([reading, "crashes", app] as const),
      () => {
        const times = kinds.flatMap(
          (kind) => crashReports.readAt(app + " " + kind) ?? [],
        );
        return times.length ? Math.min(...times) : undefined;
      },
      async (own) =>
        (
          await Promise.all(
            kinds.map((kind) =>
              crashReports(
                app + " " + kind,
                lateIn(own, place, (error, readAt) =>
                  explain(error, app, readAt),
                ),
              ).catch((error: unknown) => {
                if (!(error instanceof Paused))
                  own[place] ??= explain(error, app);
                return [];
              }),
            ),
          )
        ).flat(),
    );
  };
  async function readSources(
    agentTaskIds: string[] = [],
    hints?: AgentHints,
    projects: Used[] = [],
    // The tasks of agents whose projects pause them.
    resting = new Set<string>(),
  ): Promise<
    // `withheld` names the services where a task that Ducky may not show hides them all.
    Omit<Snapshot, "agents"> & { states?: States; withheld?: string[] }
  > {
    const errors: Snapshot["errors"] = {};
    const states: States = {
      ...{ tasks: new Map(), code: new Map(), crashes: new Map() },
    };
    const reading = { errors, states };
    const repositories = distinct(projects.map((p) => p.repository));
    const [lists, healthRows, prs, issues] = await Promise.all([
      Promise.all(
        everyTasks().map(async (service) => ({
          service,
          rows: await readLists(service, projects, reading),
        })),
      ),
      readHealths(repositories, errors),
      readPersonalPRs(repositories, reading),
      Promise.all(
        distinct(projects.flatMap((p) => p.services?.crashes?.app ?? [])).map(
          (app) => readApp(app, reading),
        ),
      ).then((lists) => lists.flat()),
    ]);
    // The code does not answer at all, which one notice says.
    if (codeServices().some((s) => errors[s.errors])) delete errors.health;
    const prTasks = new Set(prs.flatMap((pr) => pr.taskIds ?? []));
    const agentPrTasks = prs
      .filter(
        (pr) =>
          hints?.prNumbers.includes(pr.number) ||
          hints?.prUrls.includes(pr.url) ||
          (!pr.isCrossRepository && hints?.branches.includes(pr.branch)),
      )
      .flatMap((pr) => pr.taskIds ?? []);
    const candidates = [
      ...agentTaskIds.filter((id) => prTasks.has(id)),
      ...agentPrTasks,
      ...agentTaskIds,
      ...prTasks,
    ];
    const referenced = new Set(candidates);
    // What only an agent or a pull request of a project with paused tasks names.
    const asked = new Set([
      ...agentTaskIds.filter((id) => !resting.has(id)),
      ...prs
        .filter((pr) =>
          projects.some(
            (p) =>
              !p.services?.tasks?.pausedAt &&
              p.repository.toLowerCase() === repositoryOf(pr.url),
          ),
        )
        .flatMap((pr) => pr.taskIds ?? []),
    ]);
    const held = new Set(candidates.filter((id) => !asked.has(id)));
    // Two projects can hold the same task, each with the links to its repository.
    const listed = new Map<string, Listed>();
    for (const { rows } of lists)
      for (const list of rows ?? [])
        for (const { task, related } of list.listed) {
          const same = listed.get(task.id)?.task;
          listed.set(task.id, {
            task: {
              ...task,
              prUrls: [
                ...new Set([...(same?.prUrls ?? []), ...(task.prUrls ?? [])]),
              ],
              linkedOnly: list.mine.has(task.id) ? undefined : true,
            },
            related,
          });
        }
    const all = [...listed.values()];
    const beside = new Map<string, Linked>();
    await Promise.all(
      lists.map(async ({ rows, service }) => {
        // Without a project or a link that uses it, there is nothing to ask.
        if (!rows || !candidates.some(service.owns)) return;
        const found = await readsOf(service).beside({
          asks: [...asked].some(service.owns),
          late: lateTasks(errors, service),
          failed(error) {
            errors[service.errors] ??= readsOf(service).explain(error);
          },
        });
        if (found) beside.set(service.tracker, found);
      }),
    );
    const { tasks, withheld } = await withLinked(
      await relate(
        all.filter(({ task }) => !task.linkedOnly || referenced.has(task.id)),
        {
          older: true,
          others: all.map(({ task }) => task),
          isHeld: () => false,
        },
      ),
      ...([candidates, beside, errors, true, held] as const),
    );
    const shown = new Set(tasks.map((t) => t.id));
    // Not the ones that lack something, because the rest would later look new.
    const complete = lists
      .flatMap(({ rows }) => rows ?? [])
      .filter(
        ({ mine, whole }) => whole && [...mine].every((id) => shown.has(id)),
      );
    return {
      tasks: await withoutClosedPRs(tasks, prs),
      prs,
      issues,
      health: healthRows,
      errors,
      taskLists: Object.fromEntries(
        complete.map(({ key, mine }) => [key, [...mine]]),
      ),
      states,
      withheld: [
        ...withheld,
        ...lists.flatMap(({ rows, service }) => (rows ? [] : service.tracker)),
      ],
    };
  }

  // For a planned start, which must not rely on an older list. The next read of
  // these tasks waits for a new one.
  const forgetTasks = (tasks: TaskSource, repository: string) =>
    readsIn(tasks).forget({ repository, tasks });

  // After a merge, the next read shows what it changed.
  function settleMerge(url: string, closes: { id: string; open: boolean }[]) {
    codeAt(url)!.settleMerge(repositoryOf(url)!, url);
    for (const { id, open } of closes) settleClosing(id, open);
  }

  // What the lists still say about a task that was just closed.
  const settleClosing = (id: string, open: boolean) =>
    readsFor(id).settle?.(id, open);

  // The pull requests of a project, among the open ones of its repository.
  function pullsOf(
    source: TaskSource,
    prs: Open[],
    tasks: Task[],
    hints?: Pick<AgentHints, "branches" | "prNumbers">,
  ) {
    const taskIds = new Set(tasks.map((t) => t.id));
    const urls = new Set(tasks.flatMap((t) => t.prUrls ?? []));
    const numbers = new Set(hints?.prNumbers);
    return prs.filter(
      ({ pr }) =>
        // The project is the repository.
        hasEveryPull({ tasks: source }) ||
        numbers.has(pr.number) ||
        (!pr.isCrossRepository && hints?.branches.includes(pr.branch)) ||
        urls.has(pr.url.toLowerCase()) ||
        pr.taskIds.some((id) => taskIds.has(id)),
    );
  }

  // What the page of a project has, from the last answers. It asks nothing. `unread` when
  // a list is missing, which is not the same as an empty one.
  function lastListed(
    source: TaskSource,
    repository: string,
    // The tasks that only its agents bring.
    linked: Task[],
    hints?: Pick<AgentHints, "branches" | "prNumbers">,
    // From the last `readSources`.
    withheld: string[] = [],
  ): Pick<Snapshot, "tasks" | "prs"> & { unread: boolean } {
    const listed = withheld.includes(source.tracker)
      ? undefined
      : readsIn(source).last({ repository, tasks: source });
    const own = listed ?? [];
    const tasks = [
      ...own,
      ...linked
        .filter((task) => !own.some((t) => t.id === task.id))
        .map((task) => ({ ...task, linkedOnly: true })),
    ];
    const found = codeFor(repository).lastPulls(repository);
    const open = notMerged(found ?? []).filter(({ pr }) =>
      isAt(pr, repository),
    );
    return {
      tasks,
      prs: pullsOf(source, open, tasks, hints).map(({ pr, authored }) => ({
        ...pr,
        mine: authored,
      })),
      unread: !listed || !found,
    };
  }

  // Only a page may set `older`. It then gets the last answers at once, also after a
  // failure. A change gets the current ones, or the reason why it cannot.
  async function readProjectSources(
    source: TaskSource,
    repository: string,
    assignmentTaskIds: string[] = [],
    hints?: Pick<AgentHints, "branches" | "prNumbers">,
    older = false,
  ): Promise<Pick<Snapshot, "tasks" | "prs" | "errors">> {
    const errors: Snapshot["errors"] = {};
    const service = tasksIn(source);
    const reads = readsOf(service);
    const home: Home = { repository, tasks: source };
    // A page says apart that something is paused. Anything else must not take what is
    // missing for absent.
    const isPause = (error: unknown) => older && error instanceof Paused;
    const taskPlace = service.errors;
    const { account, errors: place, isRepository, name } = codeOf(repository);
    const valid = isRepository(repository);
    if (!valid) errors[place] = `Invalid ${name} repository.`;
    const [list, prs] = await Promise.all([
      reads
        .list(home, older ? lateTasks(errors, service, repository) : undefined)
        .catch((error: unknown) => {
          if (!isPause(error))
            errors[taskPlace] = reads.explain(error, listOf(home));
          return undefined;
        }),
      valid
        ? codeFor(repository)
            .listPulls(
              repository,
              older ? latePulls(errors, place, repository) : undefined,
            )
            .then(
              (found) =>
                notMerged(found).filter(({ pr }) => isAt(pr, repository)),
              (error: unknown) => {
                if (!isPause(error))
                  errors[place] = explain(name, error, { what: repository });
                return [];
              },
            )
        : [],
    ]);
    const isPaused = !!reads.rests?.(home);
    const own = await relate(list?.listed ?? [], {
      older,
      isHeld: () => isPaused,
    });
    const unlisted = (list && reads.unlisted?.(home, own)) ?? [];
    const candidates = [...unlisted, ...assignmentTaskIds];
    const beside = new Map<string, Linked>();
    if (list)
      for (const other of everyTasks())
        if (candidates.some(other.owns)) {
          const found = await readsOf(other).besideList(home, older);
          if (found) beside.set(other.tracker, found);
        }
    const { tasks: found } = beside.size
      ? await withLinked(
          ...([own, candidates, beside, errors, older] as const),
          isPaused ? new Set(candidates) : undefined,
        )
      : { tasks: own };
    const all = found.map((task) =>
      unlisted.includes(task.id) ? { ...task, linkedOnly: undefined } : task,
    );
    const tasks = await withoutClosedPRs(
      all,
      prs.map(({ pr }) => pr),
    );
    if (list?.missing) errors[taskPlace] ??= list.missing.text;
    const chosen = pullsOf(source, prs, tasks, hints);
    const login = chosen.some(({ author }) => author)
      ? await codeFor(repository)
          .me(older ? latePulls(errors, account, repository) : undefined)
          .catch((error: unknown) => {
            errors[account] =
              "Ducky cannot tell which pull requests are yours. " +
              explain(name, error);
            return undefined;
          })
      : undefined;
    return {
      tasks,
      prs: chosen.map(({ pr, author }) => ({
        ...pr,
        // The list of a project says it only in the overview.
        reviewRequestedFromMe: false,
        mine: wrote(author, login),
      })),
      errors,
    };
  }
  // What a page still shows of a paused service, by the name of its cache.
  const reports = { ...keeps(crashReports, z.array(issue)), name: "reports" };
  const caches = new Map<string, Kept>(
    [
      reports,
      ...[...made.values()].flatMap(({ code, tasks }) => [
        ...(code ? [code.kept] : []),
        ...(tasks ? [tasks.kept] : []),
      ]),
    ].map((kept) => [kept.name, kept]),
  );
  // What Ducky writes to complete a task, where it can.
  const completing = (id: string) => {
    const { completes } = readsFor(id);
    if (!completes) throw Error("Ducky cannot complete this task");
    return completes;
  };
  // A new read gets a file of its own, and one line here in alphabetical order.
  return {
    ...(Object.fromEntries(
      repositoryReads.map((name) => [name, byRepository(name)]),
    ) as Pick<CodeReads, RepositoryRead>),
    // Waits for what is read in the background. Whether something new was read since
    // the last call, which an earlier refresh may not show.
    async arrived() {
      await Promise.allSettled(reading);
      const news = landed;
      landed = false;
      return news;
    },
    // The last answers of what these projects pause, to keep them after a restart.
    pausedAnswers: (projects: Used[]): KeptAnswer[] =>
      projects.flatMap((project) => {
        const { code: pulls, crashes, tasks } = project.services ?? {};
        const wanted: [string, string][] = [];
        if (pulls?.pausedAt)
          wanted.push([
            codeFor(project.repository).kept.name,
            project.repository,
          ]);
        if (tasks?.pausedAt) {
          const { keyOf, name } = readsIn(project.tasks).kept;
          wanted.push([name, keyOf(project)]);
        }
        if (crashes?.pausedAt)
          for (const kind of kinds)
            wanted.push([reports.name, crashes.app + " " + kind]);
        return wanted.map(([name, key]) => {
          const kept = caches.get(name)!;
          const value = kept.peek(key);
          return {
            ...{ name, key, readAt: kept.readAt(key) },
            // A list that Ducky may not show is read again.
            value: value instanceof Withheld ? undefined : value,
          };
        });
      }),
    // Only for the answers that `pausedAnswers` gave, before the first read.
    restoreAnswers(answers: KeptAnswer[]) {
      for (const { key, name, readAt, value } of answers)
        if (readAt !== undefined && value !== undefined)
          caches.get(name)?.restore(key, value, readAt);
    },
    followWritten(read: Tools["written"]) {
      written = read;
    },
    // What a prompt needs of a task that only Ducky has.
    writtenTasks: (id?: string) =>
      written()
        .filter((w) => w.id === id)
        .map(toTask),
    checkApp: (app: string) => crashesFor(app).check(app),
    // A list that nobody can read is refused. The name comes from the list, if it has one.
    choosePlace: async (tracker: string, id: string) =>
      readsIn({ tracker }).places!.choose(id),
    checkTasks: (home: Home) => readsIn(home.tasks).check(home),
    closeTask: async (id: string) => completing(id).close(id),
    commentTask: async (id: string, body: string) =>
      completing(id).comment(id, body),
    forgetTasks,
    gate,
    lastListed,
    limits,
    pace,
    readOpenPRs,
    readPRState: async (url: string) => codeAt(url)!.readPRState(url),
    readProjectSources,
    readSources,
    readTaskComments: async (id: string, since: string) =>
      completing(id).comments(id, since),
    readTaskDetail,
    readTaskPRs,
    readTaskState,
    // As it is now, for a decision to close it.
    readTaskToClose: async (id: string) => completing(id).read(id),
    // Throws for a report that no list has.
    readTrace: (app: string, id: string) => samples(app + " " + id),
    // Absent for a service without a choice of places.
    readPlaces: (tracker: string) => readsIn({ tracker }).places?.list(),
    searchTasks: async (tracker: string, query: string) =>
      (await readsIn({ tracker }).search?.(query)) ?? [],
    settleClosing,
    settleMerge,
    whyRefused: (url: string, error: unknown) => codeAt(url)!.whyRefused(error),
    // Whether the owner wrote everything that an agent reads there.
    wroteTask: (id: string) => readsFor(id).wrote(id),
  };
}

export type Sources = ReturnType<typeof createSources>;
