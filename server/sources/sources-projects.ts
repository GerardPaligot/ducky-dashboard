import { type PR } from "../../shared/schema/pulls.ts";
import { codeOf, everyTasks, tasksIn } from "../../services/index.ts";
import { isAt } from "../../shared/links.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task, type TaskSource } from "../../shared/schema/tasks.ts";
import { hasEveryPull, listKey } from "../../shared/tasks.ts";
import { Paused } from "./gate.ts";
import { explain } from "./problems.ts";
import { wrote, type Home, type Linked, type Open } from "./roles.ts";
import { type AgentHints, listOf, type Reads } from "./sources-reads.ts";
import { type TaskReads } from "./sources-tasks.ts";

export function createProjectReads(reads: Reads, tasks: TaskReads) {
  const { codeFor, latePulls, lateTasks, notMerged, readsIn, readsOf } = reads;
  const { relate, withLinked, withoutClosedPRs } = tasks;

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
  ): Promise<
    Pick<Snapshot, "tasks" | "prs" | "errors" | "taskLists"> & {
      // When the list of the tasks was read.
      listedAt?: number;
    }
  > {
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
    // Which tasks of the list are the owner's. It is from the same answer.
    const owned =
      list && !list.missing
        ? await reads.own(home, () => {}).catch(() => undefined)
        : undefined;
    const listedAt = reads.readAt(home);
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
      ...(owned?.whole &&
        !errors[taskPlace] && {
          taskLists: { [listKey(home)]: [...owned.mine] },
          listedAt,
        }),
    };
  }
  // The open pull requests of one repository that are the owner's, or ask for their
  // review. `failed` gets why an older answer stands.
  async function readProjectPulls(
    repository: string,
    failed: (problem: string) => void,
  ): Promise<PR[]> {
    const { errors: place, name } = codeOf(repository);
    const errors: Snapshot["errors"] = {};
    const found = await codeFor(repository)
      .listPulls(repository, latePulls(errors, place, repository))
      .catch((error: unknown) => {
        if (!(error instanceof Paused))
          errors[place] = explain(name, error, { what: repository });
        return codeFor(repository).lastPulls(repository) ?? [];
      });
    if (errors[place]) failed(errors[place]);
    return notMerged(found)
      .filter(
        ({ pr, authored }) =>
          isAt(pr, repository) && (authored || pr.reviewRequestedFromMe),
      )
      .map(({ pr, authored }) => ({ ...pr, mine: authored }));
  }
  return { lastListed, readProjectPulls, readProjectSources };
}
