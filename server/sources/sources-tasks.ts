import { codeOf, everyTasks, tasksIn, tasksOf } from "../../services/index.ts";
import { isAt, numberOf, repositoryOf, taskPRs } from "../../shared/links.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  taskId,
  type Task,
  type TaskSource,
} from "../../shared/schema/tasks.ts";
import { byKey } from "./cache.ts";
import { Paused } from "./gate.ts";
import { explain } from "./problems.ts";
import {
  Withheld,
  type Linked,
  type Listed,
  type TasksReads,
} from "./roles.ts";
import { type Reads } from "./sources-reads.ts";

export function createTaskReads(reads: Reads) {
  const {
    codeFor,
    inFlight,
    isMerged,
    lateTasks,
    readsFor,
    readsIn,
    readsOf,
    watchedBy,
  } = reads;

  const taskStates = byKey(
    (id: string) => {
      const service = tasksOf(id);
      return watchedBy(service.name)("task state", readsOf(service).state)(id);
    },
    (task) => (task?.state === "complete" ? 300 : 60),
    undefined,
    1024,
  );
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
    let available = 8 - inFlight();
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
  // Who wrote it, and its text as it is now.
  const readOrigin = async (id: string) => readsFor(id).origin(id);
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

  // For a planned start, which must not rely on an older list. The next read of
  // these tasks waits for a new one.
  const forgetTasks = (tasks: TaskSource, repository: string) =>
    readsIn(tasks).forget({ repository, tasks });

  // What the lists still say about a task that was just closed.
  const settleClosing = (id: string, open: boolean) =>
    readsFor(id).settle?.(id, open);
  // What Ducky writes to complete a task, where it can.
  const completing = (id: string) => {
    const { completes } = readsFor(id);
    if (!completes) throw Error("Ducky cannot complete this task");
    return completes;
  };
  // Runs the command of the owner that marks a task as done, once.
  async function markTask(id: string) {
    const { marks } = readsFor(id);
    if (!marks) throw Error("No command marks this task as done");
    await marks.run(id);
  }
  return {
    completing,
    forgetTasks,
    markTask,
    readOrigin,
    readTaskDetail,
    readTaskPRs,
    readTaskState,
    relate,
    settleClosing,
    withLinked,
    withoutClosedPRs,
  };
}

export type TaskReads = ReturnType<typeof createTaskReads>;
