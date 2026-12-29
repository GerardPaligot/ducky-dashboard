import {
  codeOf,
  codeServices,
  crashesOf,
  everyTasks,
  tasksIn,
} from "../../services/index.ts";
import { repositoryOf } from "../../shared/links.ts";
import { type Health } from "../../shared/schema/health.ts";
import { issue } from "../../shared/schema/issues.ts";
import { type Pausable } from "../../shared/schema/services.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { listKey } from "../../shared/tasks.ts";
import { byKey } from "./cache.ts";
import { Paused } from "./gate.ts";
import { Withheld, type Home, type Linked, type Listed } from "./roles.ts";
import {
  type AgentHints,
  distinct,
  distinctBy,
  kinds,
  listOf,
  type Reading,
  type Reads,
  type State,
  type States,
  type Used,
} from "./sources-reads.ts";
import { type TaskReads } from "./sources-tasks.ts";

export function createOverview(reads: Reads, tasks: TaskReads) {
  const {
    codeFor,
    crashesFor,
    failed,
    gate,
    lateIn,
    latePulls,
    lateTasks,
    notMerged,
    readsOf,
    watchedBy,
  } = reads;
  const { relate, withLinked, withoutClosedPRs } = tasks;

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
  return { crashReports, readSources, samples };
}
