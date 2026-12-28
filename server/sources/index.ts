import { createHash } from "node:crypto";
import { z } from "zod";
import { repositoryOf, taskPRs } from "../../shared/links.ts";
import { type Health } from "../../shared/schema/health.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  asanaKind,
  taskId,
  type AsanaKind,
  type AsanaSource,
  type Task,
  type TaskSource,
} from "../../shared/schema/tasks.ts";
import {
  issueReferences,
  issueRepository,
  listKey,
  taskErrors,
  trackerOf,
  type Tracker,
} from "../../shared/tasks.ts";
import {
  InvalidAsanaQuery,
  RestrictedTask,
  UnknownAsanaSource,
  asana,
  asanaReference,
  asanaWorkspace,
  checkSensitivity,
  checkTask,
  gid,
  inMeta,
  isHidden,
  isMine as isMyTask,
  isMissing,
  namedResource,
  readMe,
  readRelated,
  readTree,
  taskFields,
  taskSchema,
  toListed,
  toTask,
  withRelations,
  type Listed,
} from "./asana.ts";
import { type Git } from "../git.ts";
import { Refusal } from "../refusal.ts";
import { createBranches } from "./branches.ts";
import { atMost, byKey, cached, quietly, type Late } from "./cache.ts";
import { createFindings, readThreads } from "./findings.ts";
import {
  matchesRepo,
  readCommenter as commenterOf,
  repository,
  validRepository,
  wrote,
} from "./github.ts";
import {
  IssueProblem,
  findIssue,
  isMine,
  listIssues,
  listProblem,
  openLimit,
  readLogin,
  requireIssues,
  toTask as toIssueTask,
} from "./github-issues.ts";
import { createHealth, healthReader } from "./health.ts";
import { readMerged, readMergedTimes } from "./merged.ts";
import { createMerges } from "./merges.ts";
import { createOutcomes } from "./outcomes.ts";
import { issues, summary } from "./play-console.ts";
import { createPace } from "./pace.ts";
import { createPoints } from "./points.ts";
import { explain, type FailureLog, type Service } from "./problems.ts";
import { createPulls, type Marks } from "./pulls.ts";
import { type Read } from "./run.ts";

export type AgentHints = {
  prNumbers: number[];
  prUrls: string[];
  branches: string[];
};

// GitHub names ignore case.
const distinct = (repositories: string[]) => {
  const names = new Map<string, string>();
  for (const name of repositories)
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  return [...names.values()];
};

const limited = (repository: string) =>
  `Only the ${openLimit} latest open issues of ${repository} are read.`;

const missingPart =
  "Some subtasks could not be loaded. The list is incomplete.";

// Where the page shows the problems of each service.
const serviceOf = {
  asana: "Asana",
  github: "GitHub",
  githubAccount: "GitHub",
  githubTasks: "GitHub",
  vitals: "Play Console",
} satisfies Partial<Record<keyof Snapshot["errors"], Service>>;

type SourceKey = keyof typeof serviceOf;

const answersSoon = 15;

// How long GitHub can need to close the issues of a merge.
const closesWithin = 300_000;

// How long to wait for a list with a closed issue. A list never has one that was
// closed long before the merge.
const listedWithin = 86_400_000;

const digestOf = (...parts: (string | null | undefined)[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export function createSources(
  read: Read,
  git: Pick<Git, "originUrl">,
  log?: FailureLog,
  points = createPoints(),
) {
  const pace = createPace(points);
  const reading = new Set<Promise<unknown>>();
  let landed = false;
  // An answer can also be wrong without a command that fails.
  const watched =
    <Args extends unknown[], T>(
      service: Service | ((...args: Args) => Service),
      name: string,
      load: (...args: Args) => Promise<T>,
    ) =>
    (...args: Args) => {
      const start = Date.now();
      const source = typeof service === "function" ? service(...args) : service;
      const key = [name, ...args].join(" ");
      const value = load(...args);
      reading.add(value);
      value.then(
        () => {
          reading.delete(value);
          landed = true;
          log?.worked(source, key);
        },
        (error: unknown) => {
          reading.delete(value);
          log?.failed(source, key, error, Date.now() - start);
        },
      );
      return value;
    };
  const workspace = cached(
    watched("Asana", "workspace", () => asanaWorkspace(read)),
    300,
  );
  const repo = cached(() => repository(git), 60);
  const asanaMe = cached(
    watched("Asana", "user", () => readMe(read)),
    3600,
  );
  const me = cached(
    watched("GitHub", "login", () => readLogin(read)),
    3600,
  );
  // A merged pull request never opens again, but the lists of GitHub still hold
  // it for some seconds.
  const merged = new Set<string>();
  const notMerged = <P extends Pick<PR, "url">>(prs: P[]) =>
    prs.filter((pr) => !merged.has(pr.url.toLowerCase()));
  // The issues that a merge closes, and when it was done. Each one stays here until a
  // list has it as closed.
  const closing = new Map<string, number>();
  const stillOpen = (id: string, completed?: boolean) =>
    !completed && Date.now() < (closing.get(id) ?? 0) + closesWithin;
  // GitHub takes a closed issue out of the open list at once, but its search can find
  // it much later. Until then no list has it.
  function closingOutside(repository: string, listed: Task[]) {
    const known = new Map(listed.map((task) => [task.id, task]));
    for (const [id, mergedAt] of closing)
      if (known.get(id)?.completed || Date.now() > mergedAt + listedWithin)
        closing.delete(id);
    return [...closing.keys()].filter(
      (id) =>
        issueRepository(id) === repository.toLowerCase() && !known.has(id),
    );
  }
  const pulls = createPulls(read);
  // What the last answer about a repository said of its other lists, and when each part
  // changed.
  const marks = new Map<
    string,
    { last: Marks; issuesAt: number; branchAt: number }
  >();
  const marksOf = (repository: string) => marks.get(repository.toLowerCase());
  // Reads the other lists only when they changed, and at once.
  function mark(repository: string, last: Marks) {
    const before = marksOf(repository);
    const now = Date.now();
    const issues = before && before.last.issues !== last.issues;
    const branch = before && before.last.branch !== last.branch;
    marks.set(repository.toLowerCase(), {
      last,
      issuesAt: issues ? now : (before?.issuesAt ?? 0),
      branchAt: branch ? now : (before?.branchAt ?? 0),
    });
    if (issues && issueLists.readAt(repository))
      issueLists(repository, quietly).catch(() => {});
    if (branch) health.refreshHealth(repository);
  }
  const openPulls = byKey(
    watched("GitHub", "pulls", async (repository: string) => {
      const { pulls: found, marks: last } = await pulls.readOpen(repository);
      mark(repository, last);
      return found;
    }),
    60,
    // Another call reads the other pages, and whether a base branch is left over.
    (found) =>
      found.some(({ pr }) => pr.unresolved === undefined || !pr.mergeState),
    undefined,
    (repository, _, readAt) => pace.rest(repository, readAt, "pulls"),
  );
  const issueLists = byKey(
    watched("GitHub", "issues", (repository) =>
      listIssues(read, repository, marksOf(repository)?.last.openIssues),
    ),
    ({ rows }) =>
      rows.some((row) =>
        stillOpen(issueReferences(row.url)[0], row.state === "CLOSED"),
      )
        ? answersSoon
        : 60,
    undefined,
    undefined,
    // GitHub does not say that every link between two issues changed, so some minutes are
    // the longest wait, and none while the owner looks at them.
    (repository, { rows }, readAt) =>
      rows.some((row) =>
        stillOpen(issueReferences(row.url)[0], row.state === "CLOSED"),
      )
        ? 0
        : pace.rest(
            repository,
            readAt,
            "page",
            pace.isOpen(repository) ||
              readAt < (marksOf(repository)?.issuesAt ?? 0)
              ? 0
              : 300,
          ),
  );
  // Apart from the lists, so one that fails is read again without them. Every
  // refresh asks for all of them, so the limit must hold those of several lists.
  const related = byKey(
    watched("Asana", "related", (id) => readRelated(read, id)),
    300,
    undefined,
    1024,
  );
  const toState = (title: string, completed: boolean) => ({
    title,
    state: completed ? ("complete" as const) : ("open" as const),
  });
  // Undefined when the task does not exist, or is hidden from this account.
  const taskStates = byKey(
    watched(
      (id) => (trackerOf(id) === "asana" ? "Asana" : "GitHub"),
      "task state",
      async (id: string) => {
        if (trackerOf(id) === "asana") {
          const task = await readRelated(read, id);
          return task && toState(task.title, task.completed);
        }
        const issue = await findIssue(read, id);
        return issue && toState(issue.title, issue.state === "CLOSED");
      },
    ),
    (task) => (task?.state === "complete" ? 300 : 60),
    undefined,
    1024,
  );
  const branches = createBranches(read, pace);
  const findings = createFindings(
    watched("GitHub", "findings", (repository: string, number: number) =>
      readThreads(read, repository, number),
    ),
    pace,
  );
  const health = createHealth(
    read,
    watched("GitHub", "health", healthReader(read)),
    (repository, reading, readAt) =>
      pace.rest(
        repository,
        readAt,
        "page",
        // A branch that passed stays so until GitHub says that something changed.
        reading?.health.state.kind === "passed" &&
          marksOf(repository) &&
          readAt >= marksOf(repository)!.branchAt
          ? 600
          : 0,
      ),
  );
  const merges = createMerges(read);
  const readMergedFiles = byKey(
    watched("GitHub", "merged", (repository) =>
      readMerged(read, merges.readChangedFiles, repository),
    ),
    300,
  );
  const readOutcomes = createOutcomes(read, pace);
  let inFlight = 0;
  // The key holds what linkedTask needs. No part can contain a space.
  const linked = byKey(
    watched(
      (key) => (key.includes(" ") ? "Asana" : "GitHub"),
      "linked",
      async (key: string): Promise<Listed | undefined> => {
        const [id, workspaceId, repository] = key.split(" ");
        inFlight++;
        try {
          return await (workspaceId
            ? linkedTask(id, workspaceId, repository)
            : linkedIssue(id));
        } finally {
          inFlight--;
        }
      },
    ),
    (found) =>
      found && stillOpen(found.task.id, found.task.completed)
        ? answersSoon
        : 300,
    undefined,
    1024,
    (key, found, readAt) =>
      key.includes(" ") ||
      (found && stillOpen(found.task.id, found.task.completed))
        ? 0
        : pace.rest(issueRepository(key)!, readAt),
  );
  const crashes = cached(
    watched("Play Console", "crashes", () => issues(read, "crash")),
    900,
  );
  const anrs = cached(
    watched("Play Console", "anrs", () => issues(read, "anr")),
    900,
  );
  const reports = new Map<string, () => Promise<string>>();
  // Says why an older answer is shown, once for each place.
  const lateIn =
    (errors: Snapshot["errors"], place: SourceKey, what?: string): Late =>
    (error, readAt) => {
      errors[place] ??=
        place === "githubTasks" && what
          ? listProblem(error, what, readAt)
          : explain(serviceOf[place], error, { readAt, what });
    };
  async function fetchTask(id: string, workspaceId: string, fields: string) {
    const { data } = z
      .object({ data: taskSchema })
      .parse(
        await read(asana, [
          "tasks",
          "get",
          "--task",
          gid.parse(id),
          "--opt-fields",
          fields,
        ]),
      );
    if (
      data.gid !== id ||
      data.workspace?.gid !== workspaceId ||
      data.is_rendered_as_separator ||
      inMeta(data)
    )
      return undefined;
    return data;
  }
  async function linkedTask(
    id: string,
    workspaceId: string,
    repository?: string,
  ) {
    const data = await fetchTask(id, workspaceId, taskFields).catch(
      (error: unknown) => {
        if (!isMissing(error)) throw error;
      },
    );
    if (!data) return;
    const { task, row } = toListed(data, repository);
    return { task: { ...task, linkedOnly: true }, row };
  }
  async function linkedIssue(id: string) {
    const [row, login] = await Promise.all([
      findIssue(read, id),
      me().catch(() => undefined),
    ]);
    if (!row) return;
    return {
      task: {
        ...toIssueTask(row, issueRepository(id)!, login),
        linkedOnly: true,
      },
    };
  }
  const relatedFor = (older: boolean) => (id: string) =>
    related(id, older ? quietly : undefined);
  // The limits are shared, so a second tracker does not double the calls.
  async function withLinked(
    rows: Task[],
    candidates: string[],
    // Absent when Asana cannot be asked.
    asana: { workspaceId: string; repository?: string } | undefined,
    errors: Snapshot["errors"],
    older: boolean,
  ) {
    const known = new Set(rows.map((t) => t.id));
    const ids = [...new Set(candidates)]
      .filter(
        (id) =>
          taskId.safeParse(id).success &&
          !known.has(id) &&
          (asana || trackerOf(id) !== "asana"),
      )
      .slice(0, 64);
    // Limit each refresh even if lookups finish while other tabs are polling.
    let available = 8 - inFlight;
    let restricted: string | undefined;
    const failed = new Map<Tracker, unknown>();
    const extra = await Promise.all(
      ids.map((id) => {
        const tracker = trackerOf(id);
        const key =
          tracker === "github" || !asana
            ? id
            : [id, asana.workspaceId, asana.repository ?? ""].join(" ");
        if (linked.due(key, older) && available-- <= 0)
          return older ? linked.peek(key) : undefined;
        return linked(
          key,
          older ? lateIn(errors, taskErrors[tracker]) : undefined,
        ).catch((error: unknown) => {
          if (error instanceof RestrictedTask) restricted = error.message;
          else failed.set(tracker, error);
        });
      }),
    );
    for (const [tracker, error] of failed)
      errors[taskErrors[tracker]] ??=
        "Some linked tasks could not be loaded. " +
        explain(serviceOf[taskErrors[tracker]], error);
    const found = extra.filter((x) => !!x);
    const all = [
      ...rows,
      ...(await withRelations(relatedFor(older), found, rows)),
    ];
    if (!restricted) return all;
    errors.asana = restricted;
    return all.filter((task) => trackerOf(task.id) !== "asana");
  }
  async function readTaskDetail(
    id: string,
    repository?: string,
    // Where to look for a task that the list of its project does not hold.
    source?: TaskSource,
  ): Promise<Task> {
    const home = issueRepository(id);
    if (home) {
      const [issue, login] = await Promise.all([
        findIssue(read, id, true),
        me().catch(() => undefined),
      ]);
      if (issue)
        return {
          ...toIssueTask(issue, home, login),
          digest: digestOf(issue.title, issue.body),
        };
      throw new IssueProblem(
        404,
        "This issue is not on GitHub, or your account cannot see it.",
      );
    }
    const row = await fetchTask(id, await workspace(), taskFields);
    if (!row) throw new UnknownAsanaSource();
    if (source?.tracker === "asana" && (await isHidden(read, row, source)))
      throw new Refusal(
        404,
        "This task is in the Meta section, which Ducky does not show.",
      );
    return {
      ...toTask(row, repository),
      digest: digestOf(row.name, row.html_notes, row.notes),
    };
  }
  async function readOpenPR(
    repository: string,
    number: number,
  ): Promise<PR | undefined> {
    if (!validRepository(repository)) return;
    const found = await pulls.readOne(repository, number);
    if (!found) return;
    return {
      ...found.pr,
      mine: wrote(
        found.author,
        found.author ? await me().catch(() => undefined) : undefined,
      ),
    };
  }
  const stateOf = async (repository: string, number: number, late?: Late) =>
    (await readOutcomes(repository, [number], late).get(number)!).at(0)?.state;
  const assignedPRs = byKey(
    watched("GitHub", "assigned pull", async (key: string) => {
      const [repository, number] = key.split("#");
      return readOpenPR(repository, Number(number));
    }),
    60,
    undefined,
    1024,
    (key, _, readAt) => pace.rest(key.split("#", 1)[0], readAt, "pulls"),
  );
  // A pull request of an agent that no list holds, if it is open. One that ended is
  // asked for again after some minutes, because it can open again.
  async function readAssignedPR(
    repository: string,
    number: number,
    late: Late,
  ): Promise<PR | undefined> {
    const state = await stateOf(repository, number, late);
    if (state !== "OPEN") return;
    const pr = await assignedPRs(repository.toLowerCase() + "#" + number, late);
    return pr && notMerged([pr])[0];
  }
  // `fresh` is for a decision that must not rest on an old answer.
  function readTaskState(id: string, fresh = false) {
    if (fresh) taskStates.forget(id);
    return taskStates(id);
  }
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
        const state = merged.has(url)
          ? "MERGED"
          : await stateOf(
              repositoryOf(url)!,
              Number(url.split("/").at(-1)),
            ).catch(() => undefined);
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
    if (!validRepository(repository)) return { prs: [], partial: false };
    const linked = selected
      ? []
      : taskPRs(task.id, { tasks: [task], prs }).filter((pr) =>
          matchesRepo(pr, repository),
        );
    const missing = selected
      ? [selected]
      : (task.prUrls ?? [])
          .filter((url) => repositoryOf(url) === repository.toLowerCase())
          .map((url) => Number(url.split("/").at(-1)))
          .filter((number) => !linked.some((pr) => pr.number === number))
          .slice(0, 4);
    const results = await Promise.allSettled(
      missing.map((number) => readOpenPR(repository, number)),
    );
    for (const result of results)
      if (result.status === "fulfilled" && result.value)
        linked.push(result.value);
    const failed = results.find((result) => result.status === "rejected");
    return {
      ...(failed && { problem: explain("GitHub", failed.reason) }),
      prs: taskPRs(task.id, { tasks: [task], prs: linked }),
      partial: !!failed,
    };
  }
  // The followed repository first, then each linked one. One that fails hides
  // only its own pull requests.
  async function readPersonalPRs(linked: string[], errors: Snapshot["errors"]) {
    const followed = await repo(quietly).catch((error: unknown) => {
      errors.github ??= explain("GitHub", error);
    });
    const lists = await Promise.all(
      distinct(followed ? [followed, ...linked] : linked).map((repository) =>
        openPulls(repository, lateIn(errors, "github", repository)).then(
          (found) =>
            found
              .filter((p) => p.authored || p.pr.reviewRequestedFromMe)
              .map(({ pr, authored }) => ({ ...pr, mine: authored })),
          (error: unknown) => {
            errors.github ??= explain("GitHub", error, { what: repository });
            return [];
          },
        ),
      ),
    );
    return notMerged(lists.flat());
  }
  async function readHealths(
    repositories: string[],
    errors: Snapshot["errors"],
  ): Promise<Health[]> {
    const found = await Promise.all(
      distinct(repositories)
        .filter(validRepository)
        .map(async (repository) => {
          const older: Pick<Health, "late"> = {};
          const now = await health
            .readHealth(repository, () => (older.late = true))
            .catch((error: unknown) => {
              errors.health ??=
                `Ducky could not read the checks of the default branch of ${repository}. ` +
                explain("GitHub", error);
              return undefined;
            });
          return now && { ...now, ...older };
        }),
    );
    return found.filter((h) => !!h);
  }
  async function readIssueLists(
    repositories: string[],
    errors: Snapshot["errors"],
  ) {
    const lists = await Promise.all(
      repositories.map(async (repository) => {
        const late = lateIn(errors, "githubTasks", repository);
        try {
          const [{ rows, partial }, login] = await Promise.all([
            issueLists(repository, late),
            me(late),
          ]);
          const mine = new Set<string>();
          const tasks = rows.map((row) => {
            const task = toIssueTask(row, repository, login);
            if (isMine(row, login)) mine.add(task.id);
            return task;
          });
          return {
            key: repository.toLowerCase(),
            repository,
            tasks,
            mine,
            partial,
          };
        } catch (error) {
          errors.githubTasks ??= listProblem(error, repository);
        }
      }),
    );
    return lists.filter((list) => !!list);
  }
  // The tasks of the linked projects that use Asana, in the order of each list.
  // Undefined when one of them is restricted, which hides all of Asana.
  async function readAsanaLists(
    projects: Pick<DuckyProject, "tasks" | "repository">[],
    errors: Snapshot["errors"],
  ) {
    const late = lateIn(errors, "asana");
    let restricted: string | undefined;
    const lists = await Promise.all(
      projects.map(async (project) => {
        const { tasks: source, repository } = project;
        if (source.tracker !== "asana") return;
        try {
          const [{ listed, partial }, user] = await Promise.all([
            projectTasks(treeKey(source, repository), late),
            asanaMe(late),
          ]);
          const mine = new Set(
            listed.filter((x) => isMyTask(x, user)).map((x) => x.task.id),
          );
          return { key: listKey(project), listed, mine, partial };
        } catch (error) {
          if (error instanceof RestrictedTask) restricted = error.message;
          errors.asana ??= explain("Asana", error);
        }
      }),
    );
    if (!restricted) return lists.filter((list) => !!list);
    errors.asana = restricted;
  }
  async function readSources(
    agentTaskIds: string[] = [],
    hints?: AgentHints,
    projects: Pick<DuckyProject, "tasks" | "repository">[] = [],
  ): Promise<Omit<Snapshot, "agents">> {
    const errors: Snapshot["errors"] = {};
    const [asanaRows, healthRows, githubRows, issueRows, crashRows, anrRows] =
      await Promise.all([
        readAsanaLists(projects, errors),
        readHealths(
          projects.map((p) => p.repository),
          errors,
        ),
        readPersonalPRs(
          projects.map((p) => p.repository),
          errors,
        ),
        readIssueLists(
          distinct(
            projects
              .filter((p) => p.tasks.tracker === "github")
              .map((p) => p.repository),
          ),
          errors,
        ),
        ...[crashes, anrs].map((list) =>
          list(lateIn(errors, "vitals")).catch((error: unknown) => {
            errors.vitals ??= explain("Play Console", error);
            return [];
          }),
        ),
      ]);
    // GitHub does not answer at all, which one notice says.
    if (errors.github) delete errors.health;
    const prTasks = new Set(githubRows.flatMap((pr) => pr.taskIds ?? []));
    const agentPrTasks = githubRows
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
    // Two projects can hold the same task, each with the links to its repository.
    const listed = new Map<string, Listed>();
    for (const list of asanaRows ?? [])
      for (const { task, row } of list.listed) {
        const same = listed.get(task.id)?.task.prUrls ?? [];
        listed.set(task.id, {
          task: {
            ...task,
            prUrls: [...new Set([...same, ...(task.prUrls ?? [])])],
            linkedOnly: list.mine.has(task.id) ? undefined : true,
          },
          row,
        });
      }
    const asanaTasks = [...listed.values()];
    // Without a project or a link that uses Asana, there is nothing to ask.
    const workspaceId =
      asanaRows && candidates.some((id) => trackerOf(id) === "asana")
        ? await workspace(lateIn(errors, "asana")).catch((error: unknown) => {
            errors.asana ??= explain("Asana", error);
          })
        : undefined;
    const tasks = await withLinked(
      [
        ...(await withRelations(
          relatedFor(true),
          asanaTasks.filter(
            ({ task }) => !task.linkedOnly || referenced.has(task.id),
          ),
          asanaTasks.map(({ task }) => task),
        )),
        ...issueRows.flatMap((list) =>
          list.tasks.flatMap((task) =>
            list.mine.has(task.id)
              ? [task]
              : referenced.has(task.id)
                ? [{ ...task, linkedOnly: true }]
                : [],
          ),
        ),
      ],
      candidates,
      workspaceId
        ? {
            workspaceId,
            repository: await repo(quietly).catch(() => undefined),
          }
        : undefined,
      errors,
      true,
    );
    if (asanaRows?.some((list) => list.partial)) errors.asana ??= missingPart;
    const long = issueRows.find((list) => list.partial);
    if (long) errors.githubTasks ??= limited(long.repository);
    const issues = [...crashRows, ...anrRows];
    for (const id of reports.keys())
      if (!issues.some((i) => i.id === id)) reports.delete(id);
    for (const issue of issues)
      if (!reports.has(issue.id))
        reports.set(
          issue.id,
          cached(() => summary(read, issue), 300),
        );
    const shown = new Set(tasks.map((t) => t.id));
    // Not the ones that lack something, because the rest would later look new.
    const complete = [
      ...(asanaRows ?? []).filter((list) => !list.partial),
      ...issueRows,
    ].filter(({ mine }) => [...mine].every((id) => shown.has(id)));
    return {
      tasks: await withoutClosedPRs(tasks, githubRows),
      prs: githubRows,
      issues,
      health: healthRows,
      errors,
      taskLists: Object.fromEntries(
        complete.map(({ key, mine }) => [key, [...mine]]),
      ),
    };
  }
  async function readTrace(id: string) {
    const lookup = reports.get(id);
    if (!lookup) throw Error("Unknown issue");
    try {
      return await lookup();
    } catch {
      throw Error("Report unavailable");
    }
  }

  async function getAsanaProject(
    id: string,
    kind: AsanaKind,
  ): Promise<AsanaSource> {
    const raw = await read(asana, [
      kind + "s",
      "get",
      "--" + kind,
      gid.parse(id),
      "--opt-fields",
      kind === "task" ? taskFields : "name,workspace.gid",
    ]).catch((error: unknown) => {
      if (isMissing(error)) throw new UnknownAsanaSource();
      throw error;
    });
    const { data } = z
      .object({
        data: taskSchema
          .pick({ gid: true, name: true, projects: true, parent: true })
          .extend({
            workspace: z.object({ gid }),
            html_notes: z.string().nullish(),
          }),
      })
      .parse(raw);
    checkTask(data);
    if (data.gid !== id || data.workspace.gid !== (await workspace()))
      throw new UnknownAsanaSource();
    return { id, name: data.name, asanaKind: kind };
  }

  async function searchAsanaProjects(query: string): Promise<AsanaSource[]> {
    const q = query.trim();
    const reference = asanaReference(q);
    if (reference) {
      const kinds: AsanaKind[] = reference.kind
        ? [reference.kind]
        : ["project", "task"];
      for (const kind of kinds) {
        try {
          return [await getAsanaProject(reference.id, kind)];
        } catch (error) {
          if (!(error instanceof UnknownAsanaSource)) throw error;
        }
      }
      return [];
    }
    if (/^[-@]|[\x00-\x1f]/i.test(q) || q.length > 200)
      throw new InvalidAsanaQuery();
    const { data } = z
      .object({ data: z.array(namedResource) })
      .parse(
        await read(asana, [
          "typeahead",
          "search",
          "--workspace",
          await workspace(),
          "--resource-type",
          "project",
          "--count",
          "20",
          ...(q ? ["--query", q] : []),
        ]),
      );
    checkSensitivity(data.map((p) => p.name));
    return data.map((p) => ({ id: p.gid, name: p.name, asanaKind: "project" }));
  }

  async function issueTasks(repository: string, late?: Late) {
    const [{ rows, partial }, login] = await Promise.all([
      issueLists(repository, late),
      me(late && quietly).catch(() => undefined),
    ]);
    return {
      listed: rows.map((row): Listed => ({
        task: toIssueTask(row, repository, login),
      })),
      partial,
    };
  }

  // Every linked project is read at once, so they share this limit.
  const treeRead = atMost(8, read);
  const loadTree = watched("Asana", "project", async (key: string) => {
    const [source, id, repository] = key.split(":");
    const kind = asanaKind.parse(source);
    await getAsanaProject(id, kind);
    return readTree(treeRead, kind, id, await workspace(), repository);
  });
  // A restricted project costs a whole read to find, so it is kept like a list.
  const trees = byKey(
    (key) =>
      loadTree(key).catch((error: unknown) => {
        if (error instanceof RestrictedTask) return error;
        throw error;
      }),
    300,
    (tree) => !(tree instanceof RestrictedTask) && tree.partial,
  );
  async function projectTasks(key: string, late?: Late) {
    const tree = await trees(key, late);
    if (tree instanceof RestrictedTask) throw tree;
    return tree;
  }

  const treeKey = (
    { kind, id }: Extract<TaskSource, { tracker: "asana" }>,
    repository: string,
  ) => [kind, id, validRepository(repository) ? repository : ""].join(":");

  // For a planned start, which must not rely on an older list. The next read of
  // these tasks waits for a new one.
  function forgetTasks(source: TaskSource, repository: string) {
    if (source.tracker === "asana") trees.forget(treeKey(source, repository));
    else issueLists.forget(repository);
  }

  // After a merge, the next read shows what it changed.
  function settleMerge(url: string, closes: { id: string; open: boolean }[]) {
    const repository = repositoryOf(url)!;
    merged.add(url.toLowerCase());
    openPulls.forget(repository);
    issueLists.forget(repository);
    readOutcomes.forget(repository);
    health.forgetHealth(repository);
    // One that is based on the merged branch gets another base.
    assignedPRs.forgetAll((key) =>
      key.startsWith(repository.toLowerCase() + "#"),
    );
    branches.forgetBranches(repository);
    for (const { id, open } of closes) {
      const home = issueRepository(id)!;
      const row = issueLists
        .last(home)
        ?.rows.find((r) => issueReferences(r.url)[0] === id);
      // One that was closed before can be too old for every list, so nothing would
      // end the wait.
      if (open || row?.state === "OPEN") closing.set(id, Date.now());
      issueLists.forget(home);
      // It stays as it was if GitHub does not answer when it is read alone.
      if (row)
        linked.replace(id, {
          task: { ...toIssueTask(row, home, me.peek()), linkedOnly: true },
        });
      else linked.forget(id);
    }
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
    const late = (place: SourceKey) =>
      older ? lateIn(errors, place, repository) : undefined;
    const taskPlace = taskErrors[source.tracker];
    const valid = validRepository(repository);
    if (!valid) errors.github = "Invalid GitHub repository.";
    const [list, prs] = await Promise.all([
      (source.tracker === "asana"
        ? projectTasks(treeKey(source, repository), late("asana"))
        : issueTasks(repository, late("githubTasks"))
      ).catch((error: unknown) => {
        errors[taskPlace] =
          source.tracker === "asana"
            ? explain("Asana", error)
            : listProblem(error, repository);
        return undefined;
      }),
      valid
        ? openPulls(repository, late("github")).then(
            (found) =>
              found.filter(
                ({ pr }) =>
                  matchesRepo(pr, repository) && notMerged([pr]).length,
              ),
            (error: unknown) => {
              errors.github = explain("GitHub", error, { what: repository });
              return [];
            },
          )
        : [],
    ]);
    const own = await withRelations(relatedFor(older), list?.listed ?? []);
    const unlisted =
      source.tracker === "github" && list
        ? closingOutside(repository, own)
        : [];
    const candidates = [...unlisted, ...assignmentTaskIds];
    const found =
      list && candidates.length
        ? await withLinked(
            own,
            candidates,
            source.tracker === "asana"
              ? {
                  workspaceId: await workspace(older ? quietly : undefined),
                  repository,
                }
              : undefined,
            errors,
            older,
          )
        : own;
    const all = found.map((task) =>
      unlisted.includes(task.id) ? { ...task, linkedOnly: undefined } : task,
    );
    const tasks = await withoutClosedPRs(
      all,
      prs.map(({ pr }) => pr),
    );
    if (list?.partial)
      errors[taskPlace] ??=
        source.tracker === "asana" ? missingPart : limited(repository);
    const taskIds = new Set(tasks.map((t) => t.id));
    const urls = new Set(tasks.flatMap((t) => t.prUrls ?? []));
    const numbers = new Set(hints?.prNumbers);
    const chosen = prs.filter(
      ({ pr }) =>
        // The project is the repository.
        source.tracker === "github" ||
        numbers.has(pr.number) ||
        (!pr.isCrossRepository && hints?.branches.includes(pr.branch)) ||
        urls.has(pr.url.toLowerCase()) ||
        pr.taskIds.some((id) => taskIds.has(id)),
    );
    const login = chosen.some(({ author }) => author)
      ? await me(late("githubAccount")).catch((error: unknown) => {
          errors.githubAccount =
            "Ducky cannot tell which pull requests are yours. " +
            explain("GitHub", error);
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
  // A new read gets a file of its own, and one line here in alphabetical order.
  return {
    // Waits for what is read in the background. Whether something new was read since
    // the last call, which an earlier refresh may not show.
    async arrived() {
      await Promise.allSettled(reading);
      const news = landed;
      landed = false;
      return news;
    },
    ...branches,
    ...findings,
    checkIssues: (repository: string) => requireIssues(read, repository),
    forgetTasks,
    getAsanaProject,
    ...merges,
    pace,
    points,
    // When the list of a repository was read. Without a read.
    pullsReadAt: (repository: string) => openPulls.readAt(repository),
    readCommenter: (repository: string) => commenterOf(read, repository),
    readAssignedPR,
    readHealth: health.readHealth,
    readMergedFiles: (repository: string) => readMergedFiles(repository),
    readMergedTimes: watched("GitHub", "merged", (repository: string) =>
      readMergedTimes(read, repository),
    ),
    readOpenPR,
    readOutcomes: (...wanted: Parameters<typeof readOutcomes>) =>
      readOutcomes(...wanted),
    readProjectSources,
    readSources,
    readTaskDetail,
    readTaskPRs,
    readTaskState,
    readTrace,
    rerunChecks: health.rerunChecks,
    searchAsanaProjects,
    settleMerge,
  };
}

export type Sources = ReturnType<typeof createSources>;
