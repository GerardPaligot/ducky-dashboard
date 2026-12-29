import { createHash } from "node:crypto";
import { z } from "zod";
import { repositoryOf, taskPRs } from "../../shared/links.ts";
import { type Health } from "../../shared/schema/health.ts";
import { issue } from "../../shared/schema/issues.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import {
  type Pausable,
  type ProjectServices,
} from "../../shared/schema/services.ts";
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
  treeAnswer,
  withRelations,
  type AsanaRow,
  type Listed,
} from "./asana.ts";
import { type Git } from "../git.ts";
import { Refusal } from "../refusal.ts";
import { createBranches } from "./branches.ts";
import { atMost, byKey, cached, quietly, type Late } from "./cache.ts";
import { createClosings, issueDigest } from "./closings.ts";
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
  issueAnswer,
  listIssues,
  listProblem,
  openLimit,
  readLogin,
  requireIssues,
  toTask as toIssueTask,
} from "./github-issues.ts";
import { Paused, createGate } from "./gate.ts";
import { createHealth, healthReader } from "./health.ts";
import { readMerged, readMergedTimes } from "./merged.ts";
import { createMerges } from "./merges.ts";
import { createOutcomes } from "./outcomes.ts";
import { checkApp, issues, summary } from "./play-console.ts";
import { createPace } from "./pace.ts";
import { createPoints } from "./points.ts";
import { explain, type FailureLog, type Service } from "./problems.ts";
import { createPulls, openPull, type Marks, type Open } from "./pulls.ts";
import { type Read } from "./run.ts";
import { createWriters } from "./writers.ts";

type AsanaTasks = Extract<TaskSource, { tracker: "asana" }>;

// What decides where the tasks, the code and the crashes of a project are read.
type Used = Pick<DuckyProject, "repository" | "tasks"> & {
  services?: Pick<ProjectServices, "crashes"> &
    Partial<Pick<ProjectServices, "code" | "tasks">>;
};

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

// How one repository, list or app was read.
export type State = {
  readAt?: string;
  problem?: string;
  // Nothing failed. The problem is only that there is more than Ducky reads.
  limited?: true;
};

export type States = Record<Pausable, Map<string, State>>;

export type KeptAnswer = {
  name: "issues" | "pulls" | "reports" | "tree";
  key: string;
  // Absent when nothing was read since Ducky started.
  readAt?: number;
  value?: unknown;
};

// A cache whose answers can stay after a restart. One from a version of Ducky that kept
// something else does not fit any more, and is read again after the pause.
const keeps = <T>(
  cache: Pick<ReturnType<typeof byKey<T>>, "peek" | "readAt" | "restore">,
  answer: z.ZodType<T>,
) => ({
  peek: (key: string): unknown => cache.peek(key),
  readAt: cache.readAt,
  restore(key: string, value: unknown, readAt: number) {
    const { data, success } = answer.safeParse(value);
    if (success) cache.restore(key, data, readAt);
  },
});

type Reading = { errors: Snapshot["errors"]; states: States };

const answersSoon = 15;

const kinds = issue.shape.kind.options;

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
  const gate = createGate();
  // Every read about a repository goes through one of these two.
  const readCode = gate.forCode(read);
  const readIssue = gate.forIssues(read);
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
  // For what a refresh asks about a task, whatever its list. The form of a project can
  // always ask Asana.
  const readAsana: Read = async (command, args, ...more) => {
    const flag = args.indexOf("--task");
    if (!gate.readsAsana() || (flag >= 0 && holdsTask(args[flag + 1])))
      throw new Paused("tasks");
    return read(command, args, ...more);
  };
  // Only paused lists have this task.
  function holdsTask(id: string) {
    const has = (key: string) => {
      const tree = trees.peek(key);
      return (
        !!tree &&
        !(tree instanceof RestrictedTask) &&
        tree.rows.some((row) => row.gid === id)
      );
    };
    return gate.asanaLists(true).some(has) && !gate.asanaLists(false).some(has);
  }
  const readGitHub: Read = async (...command) => {
    if (!gate.readsGitHub()) throw new Paused("code");
    return read(...command);
  };
  const repo = cached(() => repository(git), 60);
  const asanaMe = cached(
    watched("Asana", "user", () => readMe(readAsana)),
    3600,
  );
  const me = cached(
    watched("GitHub", "login", () => readLogin(readGitHub)),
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
  const pulls = createPulls(readCode);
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
      listIssues(readIssue, repository, marksOf(repository)?.last.openIssues),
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
    watched("Asana", "related", (id) => readRelated(readAsana, id)),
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
          const task = await readRelated(readAsana, id);
          return task && toState(task.title, task.completed);
        }
        const issue = await findIssue(readIssue, id);
        return issue && toState(issue.title, issue.state === "CLOSED");
      },
    ),
    (task) => (task?.state === "complete" ? 300 : 60),
    undefined,
    1024,
  );
  const branches = createBranches(readCode, pace);
  const findings = createFindings(
    watched("GitHub", "findings", (repository: string, number: number) =>
      readThreads(readCode, repository, number),
    ),
    pace,
  );
  const health = createHealth(
    readCode,
    watched("GitHub", "health", healthReader(readCode)),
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
  const merges = createMerges(readCode);
  const closings = createClosings(readIssue);
  const writers = createWriters({
    ...{ code: readCode, issues: readIssue, asana: readAsana, asanaMe },
  });
  const readMergedFiles = byKey(
    watched("GitHub", "merged", (repository) =>
      readMerged(readCode, merges.readChangedFiles, repository),
    ),
    300,
  );
  const readOutcomes = createOutcomes(readCode, pace);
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
        : gate.holdsIssue(issueRepository(key)!)
          ? Infinity
          : pace.rest(issueRepository(key)!, readAt),
  );
  // The key is the app, a space and the kind of its reports.
  const vitals = byKey(
    watched("Play Console", "reports", async (key: string) => {
      const [app, kind] = key.split(" ");
      gate.check("crashes", app);
      return issues(read, app, issue.shape.kind.parse(kind));
    }),
    900,
  );
  // One sample of each report, by its app and its ID.
  const samples = byKey(
    async (key: string) => {
      const [app, id] = key.split(" ");
      gate.check("crashes", app);
      const found = kinds
        .flatMap((kind) => vitals.peek(app + " " + kind) ?? [])
        .find((report) => report.id === id);
      if (!found) throw Error("Unknown issue");
      return summary(read, app, found);
    },
    300,
    undefined,
    64,
  );
  // Says why an older answer is shown, once for each place.
  const lateIn =
    (errors: Snapshot["errors"], place: SourceKey, what?: string): Late =>
    (error, readAt) => {
      errors[place] ??=
        place === "githubTasks" && what
          ? listProblem(error, what, readAt)
          : explain(serviceOf[place], error, { readAt, what });
    };
  // What a page says of a failure. A pause is none.
  const failed = (service: Service, error: unknown, what?: string) =>
    error instanceof Paused ? undefined : explain(service, error, { what });
  async function fetchTask(id: string, workspaceId: string, fields: string) {
    const { data } = z
      .object({ data: taskSchema })
      .parse(
        await readAsana(asana, [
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
      findIssue(readIssue, id),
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
  // Adds the related tasks. For the tasks of a paused project, nothing is asked.
  function relate(
    listed: Listed[],
    older: boolean,
    others?: Task[],
    isHeld = holdsTask,
  ) {
    const wanted = new Set(
      listed
        .filter(({ task }) => !isHeld(task.id))
        .flatMap(({ row }) => [
          ...(row?.dependencies ?? []),
          ...(row?.dependents ?? []),
        ])
        .map(({ gid }) => gid),
    );
    return withRelations(
      async (id) =>
        wanted.has(id)
          ? related(id, older ? quietly : undefined)
          : related.peek(id),
      listed,
      others,
    );
  }
  // The limits are shared, so a second tracker does not double the calls.
  async function withLinked(
    rows: Task[],
    candidates: string[],
    // Absent when Asana cannot be asked.
    asana: { workspaceId: string; repository?: string } | undefined,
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
          (asana || trackerOf(id) !== "asana"),
      )
      .slice(0, 64);
    // Limit each refresh even if lookups finish while other tabs are polling.
    let available = 8 - inFlight;
    let restricted: string | undefined;
    const problems = new Map<Tracker, unknown>();
    const extra = await Promise.all(
      ids.map((id) => {
        const tracker = trackerOf(id);
        const key =
          tracker === "github" || !asana
            ? id
            : [id, asana.workspaceId, asana.repository ?? ""].join(" ");
        if (resting?.has(id) || (linked.due(key, older) && available-- <= 0))
          return older ? linked.peek(key) : undefined;
        return linked(
          key,
          older ? lateIn(errors, taskErrors[tracker]) : undefined,
        ).catch((error: unknown) => {
          if (error instanceof RestrictedTask) restricted = error.message;
          else if (!(error instanceof Paused && older))
            problems.set(tracker, error);
        });
      }),
    );
    for (const [tracker, error] of problems)
      errors[taskErrors[tracker]] ??=
        "Some linked tasks could not be loaded. " +
        explain(serviceOf[taskErrors[tracker]], error);
    const found = extra.filter((x) => !!x);
    const all = [
      ...rows,
      ...(await relate(
        found,
        older,
        rows,
        (id) => !!resting?.has(id) || holdsTask(id),
      )),
    ];
    if (!restricted) return { tasks: all, withheld: false };
    errors.asana = restricted;
    return {
      tasks: all.filter((task) => trackerOf(task.id) !== "asana"),
      withheld: true,
    };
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
        findIssue(readIssue, id, true),
        me().catch(() => undefined),
      ]);
      if (issue)
        return {
          ...toIssueTask(issue, home, login),
          digest: issueDigest(issue.title, issue.body),
        };
      throw new IssueProblem(
        404,
        "This issue is not on GitHub, or your account cannot see it.",
      );
    }
    const row = await fetchTask(id, await workspace(), taskFields);
    if (!row) throw new UnknownAsanaSource();
    if (source?.tracker === "asana" && (await isHidden(readAsana, row, source)))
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
  // After a restart, nobody says who the owner is while everything is paused.
  const unlessPaused = (error: unknown) => {
    if (!(error instanceof Paused)) throw error;
    return undefined;
  };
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
      errors[place as SourceKey] ??= problem;
    return value;
  }
  // The open ones of everybody, from the list that the pages also use.
  const readOpenPRs = async (repository: string): Promise<PR[]> =>
    (await openPulls(repository)).map(({ pr }) => pr);
  // One repository that fails hides only its own pull requests.
  const readPersonalPRs = async (repositories: string[], reading: Reading) => {
    const lists = await Promise.all(
      repositories.map((repository) =>
        follow(
          ...([reading, "code", repository] as const),
          () => openPulls.readAt(repository),
          (own) =>
            openPulls(repository, lateIn(own, "github", repository)).then(
              (found) =>
                found
                  .filter((p) => p.authored || p.pr.reviewRequestedFromMe)
                  .map(({ pr, authored }) => ({ ...pr, mine: authored })),
              (error: unknown) => {
                own.github = failed("GitHub", error, repository);
                return [];
              },
            ),
        ),
      ),
    );
    return notMerged(lists.flat());
  };
  async function readHealths(
    repositories: string[],
    errors: Snapshot["errors"],
  ): Promise<Health[]> {
    const found = await Promise.all(
      repositories.filter(validRepository).map(async (repository) => {
        const older: Pick<Health, "late"> = {};
        const now = await health
          .readHealth(repository, () => (older.late = true))
          .catch((error: unknown) => {
            const problem = failed("GitHub", error);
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
  const readIssueList = (repository: string, reading: Reading) =>
    follow(
      ...([reading, "tasks", repository] as const),
      () => issueLists.readAt(repository),
      async (own, state) => {
        const late = lateIn(own, "githubTasks", repository);
        try {
          const [{ rows, partial }, login] = await Promise.all([
            issueLists(repository, late),
            me(late).catch(unlessPaused),
          ]);
          const mine = new Set<string>();
          const tasks = rows.map((row) => {
            const task = toIssueTask(row, repository, login);
            if (login && isMine(row, login)) mine.add(task.id);
            return task;
          });
          if (partial && !own.githubTasks) {
            own.githubTasks = limited(repository);
            state.limited = true;
          }
          const key = repository.toLowerCase();
          return { key, tasks, mine, whole: !!login };
        } catch (error) {
          if (!(error instanceof Paused))
            own.githubTasks = listProblem(error, repository);
        }
      },
    );
  // One list of Asana, in its order. Undefined when it cannot be read.
  const readAsanaList = (
    source: AsanaTasks,
    repository: string,
    reading: Reading,
  ) => {
    const key = treeKey(source);
    return follow(
      ...([reading, "tasks", key] as const),
      () => trees.readAt(key),
      async (own) => {
        const late = lateIn(own, "asana");
        try {
          const [{ listed, partial }, user] = await Promise.all([
            projectTasks(source, repository, late),
            asanaMe(late).catch(unlessPaused),
          ]);
          const mine = new Set(
            listed
              .filter((x) => user && isMyTask(x, user))
              .map((x) => x.task.id),
          );
          if (partial) own.asana ??= missingPart;
          return { key, listed, mine, whole: !partial && !!user };
        } catch (error) {
          own.asana = failed("Asana", error);
          if (error instanceof RestrictedTask) return error;
        }
      },
    );
  };
  // The tasks of the linked projects that use Asana. Undefined when one of them is
  // restricted, which hides all of Asana.
  async function readAsanaLists(projects: Used[], reading: Reading) {
    const lists = await Promise.all(
      projects.map(({ repository, tasks }) =>
        tasks.tracker === "asana"
          ? readAsanaList(tasks, repository, reading)
          : undefined,
      ),
    );
    const found = [];
    for (const list of lists)
      if (list instanceof RestrictedTask) {
        reading.errors.asana = list.message;
        return;
      } else if (list) found.push(list);
    return found;
  }
  const readApp = (app: string, reading: Reading) =>
    follow(
      ...([reading, "crashes", app] as const),
      () => {
        const times = kinds.flatMap(
          (kind) => vitals.readAt(app + " " + kind) ?? [],
        );
        return times.length ? Math.min(...times) : undefined;
      },
      async (own) =>
        (
          await Promise.all(
            kinds.map((kind) =>
              vitals(app + " " + kind, lateIn(own, "vitals", app)).catch(
                (error: unknown) => {
                  own.vitals ??= failed("Play Console", error, app);
                  return [];
                },
              ),
            ),
          )
        ).flat(),
    );
  async function readSources(
    agentTaskIds: string[] = [],
    hints?: AgentHints,
    projects: Used[] = [],
    // The tasks of agents whose projects pause them.
    resting = new Set<string>(),
  ): Promise<
    // `withheld` when a restricted task hides all of Asana.
    Omit<Snapshot, "agents"> & { states?: States; withheld?: boolean }
  > {
    const errors: Snapshot["errors"] = {};
    const states: States = {
      ...{ tasks: new Map(), code: new Map(), crashes: new Map() },
    };
    const reading = { errors, states };
    const repositories = distinct(projects.map((p) => p.repository));
    const [asanaRows, healthRows, githubRows, issueLists, issues] =
      await Promise.all([
        readAsanaLists(projects, reading),
        readHealths(repositories, errors),
        readPersonalPRs(repositories, reading),
        Promise.all(
          distinct(
            projects
              .filter((p) => p.tasks.tracker === "github")
              .map((p) => p.repository),
          ).map((repository) => readIssueList(repository, reading)),
        ),
        Promise.all(
          distinct(projects.flatMap((p) => p.services?.crashes?.app ?? [])).map(
            (app) => readApp(app, reading),
          ),
        ).then((lists) => lists.flat()),
      ]);
    const issueRows = issueLists.filter((list) => !!list);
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
    // What only an agent or a pull request of a project with paused tasks names.
    const asked = new Set([
      ...agentTaskIds.filter((id) => !resting.has(id)),
      ...githubRows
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
        ? [...asked].some((id) => trackerOf(id) === "asana") &&
          gate.readsAsana()
          ? await workspace(lateIn(errors, "asana")).catch((error: unknown) => {
              errors.asana ??= explain("Asana", error);
            })
          : workspace.peek()
        : undefined;
    const { tasks, withheld } = await withLinked(
      [
        ...(await relate(
          asanaTasks.filter(
            ({ task }) => !task.linkedOnly || referenced.has(task.id),
          ),
          true,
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
      held,
    );
    const shown = new Set(tasks.map((t) => t.id));
    // Not the ones that lack something, because the rest would later look new.
    const complete = [...(asanaRows ?? []), ...issueRows].filter(
      ({ mine, whole }) => whole && [...mine].every((id) => shown.has(id)),
    );
    return {
      tasks: await withoutClosedPRs(tasks, githubRows),
      prs: githubRows,
      issues,
      health: healthRows,
      errors,
      taskLists: Object.fromEntries(
        complete.map(({ key, mine }) => [key, [...mine]]),
      ),
      states,
      withheld: withheld || !asanaRows,
    };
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
    const [source, id] = key.split(":");
    const kind = asanaKind.parse(source);
    gate.check("tasks", key);
    await getAsanaProject(id, kind);
    return readTree(treeRead, kind, id, await workspace());
  });
  // A restricted project costs a whole read to find, so it is kept like a list. The key is
  // the one of `listKey`, so projects with the same list share it.
  const trees = byKey(
    (key) =>
      loadTree(key).catch((error: unknown) => {
        if (error instanceof RestrictedTask) return error;
        throw error;
      }),
    300,
    (tree) => !(tree instanceof RestrictedTask) && tree.partial,
  );
  // The tasks of one answer, by the repository whose pull requests they link.
  const listedFor = new WeakMap<object, Map<string, Listed[]>>();
  async function projectTasks(
    source: AsanaTasks,
    repository: string,
    late?: Late,
  ) {
    const tree = await trees(treeKey(source), late);
    if (tree instanceof RestrictedTask) throw tree;
    return { listed: listedIn(tree, repository), partial: tree.partial };
  }
  function listedIn(tree: { rows: AsanaRow[] }, repository: string) {
    const known = listedFor.get(tree) ?? new Map<string, Listed[]>();
    listedFor.set(tree, known);
    const name = repository.toLowerCase();
    const listed =
      known.get(name) ??
      tree.rows.map((row) =>
        toListed(row, validRepository(name) ? name : undefined),
      );
    known.set(name, listed);
    return listed;
  }

  const treeKey = ({ kind, id }: AsanaTasks) => kind + ":" + id;

  // For a planned start, which must not rely on an older list. The next read of
  // these tasks waits for a new one.
  function forgetTasks(source: TaskSource, repository: string) {
    if (source.tracker === "asana") trees.forget(treeKey(source));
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
    for (const { id, open } of closes) settleClosing(id, open);
  }

  // What the lists still say about an issue that was just closed.
  function settleClosing(id: string, open: boolean) {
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
        source.tracker === "github" ||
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
    withheld = false,
  ): Pick<Snapshot, "tasks" | "prs"> & { unread: boolean } {
    let listed: Task[] | undefined;
    if (source.tracker === "asana") {
      const tree = withheld ? undefined : trees.peek(treeKey(source));
      if (tree && !(tree instanceof RestrictedTask))
        listed = listedIn(tree, repository).map(({ task }) => task);
    } else
      listed = issueLists
        .last(repository)
        ?.rows.map((row) => toIssueTask(row, repository, me.peek()));
    const own = listed ?? [];
    const tasks = [
      ...own,
      ...linked
        .filter((task) => !own.some((t) => t.id === task.id))
        .map((task) => ({ ...task, linkedOnly: true })),
    ];
    const found = openPulls.last(repository);
    const open = (found ?? []).filter(
      ({ pr }) => matchesRepo(pr, repository) && notMerged([pr]).length,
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
    const late = (place: SourceKey) =>
      older ? lateIn(errors, place, repository) : undefined;
    // A page says apart that something is paused. Anything else must not take what is
    // missing for absent.
    const isPause = (error: unknown) => older && error instanceof Paused;
    const taskPlace = taskErrors[source.tracker];
    const valid = validRepository(repository);
    if (!valid) errors.github = "Invalid GitHub repository.";
    const [list, prs] = await Promise.all([
      (source.tracker === "asana"
        ? projectTasks(source, repository, late("asana"))
        : issueTasks(repository, late("githubTasks"))
      ).catch((error: unknown) => {
        if (isPause(error)) return undefined;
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
              if (!isPause(error))
                errors.github = explain("GitHub", error, { what: repository });
              return [];
            },
          )
        : [],
    ]);
    const isPaused =
      source.tracker === "asana" && gate.isPaused("tasks", treeKey(source));
    const own = await relate(
      ...([list?.listed ?? [], older, undefined] as const),
      isPaused ? () => true : undefined,
    );
    const unlisted =
      source.tracker === "github" && list
        ? closingOutside(repository, own)
        : [];
    const candidates = [...unlisted, ...assignmentTaskIds];
    const { tasks: found } =
      list && candidates.length
        ? await withLinked(
            own,
            candidates,
            source.tracker === "asana"
              ? {
                  // Without it, a paused list has only what it already knows.
                  workspaceId: isPaused
                    ? (workspace.peek() ?? "")
                    : await workspace(older ? quietly : undefined),
                  repository,
                }
              : undefined,
            errors,
            older,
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
    if (list?.partial)
      errors[taskPlace] ??=
        source.tracker === "asana" ? missingPart : limited(repository);
    const chosen = pullsOf(source, prs, tasks, hints);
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
  // What a page still shows of a paused service, by the name of its cache.
  const caches = {
    issues: keeps(issueLists, issueAnswer),
    pulls: keeps(openPulls, z.array(openPull)),
    reports: keeps(vitals, z.array(issue)),
    tree: keeps(trees, treeAnswer),
  };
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
    // The last answers of what these projects pause, to keep them after a restart.
    pausedAnswers: (projects: Used[]): KeptAnswer[] =>
      projects.flatMap(({ repository, services, tasks }) => {
        const { code, crashes, tasks: list } = services ?? {};
        const wanted: [KeptAnswer["name"], string][] = [
          ...(code?.pausedAt ? [["pulls", repository] as const] : []),
          ...(list?.pausedAt
            ? [
                tasks.tracker === "asana"
                  ? (["tree", treeKey(tasks)] as const)
                  : (["issues", repository] as const),
              ]
            : []),
          ...(crashes?.pausedAt
            ? kinds.map(
                (kind) => ["reports", crashes.app + " " + kind] as const,
              )
            : []),
        ].map(([name, key]) => [name, key]);
        return wanted.map(([name, key]) => {
          const value = caches[name].peek(key);
          return {
            ...{ name, key, readAt: caches[name].readAt(key) },
            // A list that Ducky may not show is read again.
            value: value instanceof RestrictedTask ? undefined : value,
          };
        });
      }),
    // Only for the answers that `pausedAnswers` gave, before the first read.
    restoreAnswers(answers: KeptAnswer[]) {
      for (const { key, name, readAt, value } of answers)
        if (readAt !== undefined && value !== undefined)
          caches[name].restore(key, value, readAt);
    },
    checkApp: (app: string) => checkApp(read, app),
    checkIssues: (repository: string) => requireIssues(read, repository),
    forgetTasks,
    getAsanaProject,
    gate,
    lastListed,
    ...closings,
    ...merges,
    pace,
    points,
    // When the list of a repository was read. Without a read.
    pullsReadAt: (repository: string) => openPulls.readAt(repository),
    readCommenter: (repository: string) => commenterOf(readCode, repository),
    readAssignedPR,
    readHealth: health.readHealth,
    readMergedFiles: (repository: string) => readMergedFiles(repository),
    readMergedTimes: watched("GitHub", "merged", (repository: string) =>
      readMergedTimes(readCode, repository),
    ),
    readOpenPR,
    readOpenPRs,
    readOutcomes: (...wanted: Parameters<typeof readOutcomes>) =>
      readOutcomes(...wanted),
    readProjectSources,
    readSources,
    readTaskDetail,
    readTaskPRs,
    readTaskState,
    // Throws for a report that no list has.
    readTrace: (app: string, id: string) => samples(app + " " + id),
    rerunChecks: health.rerunChecks,
    searchAsanaProjects,
    settleClosing,
    settleMerge,
    ...writers,
  };
}

export type Sources = ReturnType<typeof createSources>;
