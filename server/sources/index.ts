import { z } from "zod";
import { repositoryOf, taskPRs } from "../../shared/links.ts";
import {
  asanaKind,
  taskId,
  type AsanaKind,
  type AsanaSource,
  type DuckyProject,
  type PR,
  type Snapshot,
  type Task,
  type TaskSource,
} from "../../shared/schema.ts";
import {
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
  isMissing,
  myTasks,
  namedResource,
  readRelated,
  readTree,
  taskFields,
  taskSchema,
  toListed,
  toTask,
  withRelations,
  type Listed,
} from "./asana.ts";
import { byKey, cached, inBatches, remember, type Cached } from "./cache.ts";
import {
  github,
  matchesRepo,
  noAccess,
  prFields,
  readBranch as fetchBranch,
  pullRequest,
  readPublished as published,
  type Push,
  readCommenter as commenterOf,
  readUnresolved,
  repository,
  resolvePRs,
  toPR,
  validRepository,
  wrote,
  type Branch,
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
import { issues, summary } from "./play-console.ts";
import { run, type Read } from "./run.ts";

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

export function createSources(read: Read) {
  const workspace = cached(() => asanaWorkspace(read), 300);
  const repo = cached(() => repository(read), 60);
  const assigned = cached(
    async () =>
      myTasks(read, await workspace(), await repo().catch(() => undefined)),
    300,
    (list) => list.partial,
  );
  const me = cached(() => readLogin(read), 3600);
  const issueLists = byKey((repository) => listIssues(read, repository), 60);
  const personalPRs = byKey(
    async (repository) => resolvePRs(await github(read, repository)),
    60,
  );
  const linked = new Map<string, Cached<Listed | undefined>>();
  // Apart from the lists, so one that fails is read again without them. Every
  // refresh asks for all of them, so the limit must hold those of several lists.
  const related = byKey((id) => readRelated(read, id), 300, undefined, 1024);
  const prStates = byKey(readPRState, 300, undefined, 1024);
  const branches = new Map<string, Cached<Branch>>();
  let inFlight = 0;
  const crashes = cached(() => issues(read, "crash"), 900);
  const anrs = cached(() => issues(read, "anr"), 900);
  const reports = new Map<string, () => Promise<string>>();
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
  // The limits are shared, so a second tracker does not double the calls.
  async function withLinked(
    rows: Task[],
    candidates: string[],
    // Absent when Asana cannot be asked.
    asana: { workspaceId: string; repository?: string } | undefined,
    errors: Snapshot["errors"],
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
    const now = Date.now();
    for (const [key, entry] of linked)
      if (entry.expires <= now) linked.delete(key);
    // Limit each refresh even if lookups finish while other tabs are polling.
    let available = 8 - inFlight;
    let restricted: string | undefined;
    const failed = new Set<Tracker>();
    const extra = await Promise.all(
      ids.map((id) => {
        const issue = trackerOf(id) === "github";
        const key =
          issue || !asana
            ? id
            : asana.workspaceId + ":" + (asana.repository ?? "") + ":" + id;
        if (!linked.has(key) && available) {
          available--;
          inFlight++;
          const value: Promise<Listed | undefined> = (
            issue || !asana
              ? linkedIssue(id)
              : linkedTask(id, asana.workspaceId, asana.repository)
          ).finally(() => {
            inFlight--;
          });
          if (linked.size >= 128) linked.delete(linked.keys().next().value!);
          linked.set(key, remember(value, 300));
        }
        return linked.get(key)?.value.catch((error: unknown) => {
          if (error instanceof RestrictedTask) restricted = error.message;
          else failed.add(trackerOf(id));
        });
      }),
    );
    for (const tracker of failed)
      errors[taskErrors[tracker]] ??= "Some linked tasks could not be loaded.";
    const found = extra.filter((x) => !!x);
    const all = [...rows, ...(await withRelations(related, found, rows))];
    if (!restricted) return all;
    errors.asana = restricted;
    return all.filter((task) => trackerOf(task.id) !== "asana");
  }
  async function readTaskDetail(
    id: string,
    repository?: string,
  ): Promise<Task> {
    const home = issueRepository(id);
    if (home) {
      const [issue, login] = await Promise.all([
        findIssue(read, id),
        me().catch(() => undefined),
      ]);
      if (issue) return toIssueTask(issue, home, login);
      throw new IssueProblem(404, "This issue is no longer on GitHub.");
    }
    const row = await fetchTask(id, await workspace(), taskFields);
    if (!row) throw new UnknownAsanaSource();
    return toTask(row, repository);
  }
  async function readOpenPR(repository: string, number: number) {
    if (!validRepository(repository)) return;
    const row = pullRequest
      .extend({ state: z.string() })
      .parse(
        await read("gh", [
          "pr",
          "view",
          String(number),
          "--repo",
          repository,
          "--json",
          prFields + ",state,body",
        ]),
      );
    if (
      row.state === "OPEN" &&
      row.number === number &&
      matchesRepo(row, repository)
    )
      return toPR(
        read,
        repository,
        row,
        false,
        wrote(
          row.author?.login,
          row.author ? await me().catch(() => undefined) : undefined,
        ),
        () => readUnresolved(read, repository, [number]),
      );
  }
  const branchLists = byKey(
    async (key) => {
      // Neither part can contain a colon.
      const [repository, branch] = key.split(":");
      const rows = z
        .array(pullRequest.pick({ url: true, isCrossRepository: true }))
        .parse(
          await read("gh", [
            "pr",
            "list",
            "--repo",
            repository,
            "--head",
            branch,
            "--state",
            "open",
            "--json",
            "url,isCrossRepository",
          ]),
        );
      return rows
        .filter((row) => row.isCrossRepository === false)
        .map((row) => row.url);
    },
    300,
    undefined,
    256,
  );
  const readBranchPRs = async (repository: string, branch: string) =>
    validRepository(repository) ? branchLists(repository + ":" + branch) : [];
  async function readPRState(url: string) {
    const row = z
      .object({ state: z.enum(["MERGED", "CLOSED", "OPEN"]) })
      .parse(await read("gh", ["pr", "view", url, "--json", "state"]));
    return row.state;
  }
  // Never cached, because a planned agent starts on this answer.
  async function readMerge(repository: string, number: number) {
    if (!validRepository(repository)) throw Error("Invalid repository");
    const row = z
      .object({
        number: z.int(),
        url: z.string(),
        title: z.string(),
        state: z.enum(["MERGED", "CLOSED", "OPEN"]),
        baseRefName: z.string(),
        mergeCommit: z
          .object({ oid: z.string().regex(/^[a-f0-9]{40}$/) })
          .nullish(),
      })
      .parse(
        await read("gh", [
          "pr",
          "view",
          String(number),
          "--repo",
          repository,
          "--json",
          "number,url,title,state,baseRefName,mergeCommit",
        ]),
      );
    if (!matchesRepo(row, repository) || row.number !== number)
      throw Error("Another repository answered");
    return {
      title: row.title,
      state: row.state,
      base: row.baseRefName,
      commit: row.mergeCommit?.oid,
    };
  }
  // `fresh` is for a decision that must not rest on an old answer.
  function readBranch(
    repository: string,
    branch: string,
    commit: string,
    fresh = false,
  ) {
    const now = Date.now();
    for (const [key, entry] of branches)
      if (entry.expires <= now) branches.delete(key);
    const key = [repository, branch, commit].join(" ");
    const known = fresh ? undefined : branches.get(key);
    if (known) return known.value;
    const value = fetchBranch(read, repository, branch, commit);
    branches.set(key, remember(value, 60));
    return value;
  }
  // A link to a pull request that was merged or closed says nothing about the
  // work that is left. One that cannot be read may be open.
  async function withoutClosedPRs(tasks: Task[], prs: Pick<PR, "url">[]) {
    const listed = new Set(prs.map((pr) => pr.url.toLowerCase()));
    const urls = tasks
      .flatMap((task) => (task.completed ? [] : (task.prUrls ?? [])))
      .filter((url) => !listed.has(url));
    const closed = new Set<string>();
    await inBatches([...new Set(urls)].slice(0, 64), async (url) => {
      const state = await prStates(url).catch(() => undefined);
      if (state === "MERGED" || state === "CLOSED") closed.add(url);
    });
    return tasks.map((task) =>
      task.prUrls?.some((url) => closed.has(url))
        ? { ...task, prUrls: task.prUrls.filter((url) => !closed.has(url)) }
        : task,
    );
  }
  async function readTaskPRs(
    task: Task,
    repository: string,
    prs: PR[],
    selected?: number,
  ): Promise<{ prs: PR[]; partial: boolean }> {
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
    return {
      prs: taskPRs(task.id, { tasks: [task], prs: linked }),
      partial: results.some((result) => result.status === "rejected"),
    };
  }
  // The followed repository first, then each linked one. One that fails hides
  // only its own pull requests.
  async function readPersonalPRs(linked: string[], errors: Snapshot["errors"]) {
    const setup = "Check the GitHub origin and gh authentication.";
    const followed = await repo().catch(() => undefined);
    const lists = await Promise.all(
      distinct(followed ? [followed, ...linked] : linked).map((repository) =>
        personalPRs(repository).catch(() => {
          errors.github ??=
            repository === followed ? setup : noAccess(repository);
          return [];
        }),
      ),
    );
    if (!followed) errors.github = setup;
    return lists.flat();
  }
  async function readIssueLists(
    repositories: string[],
    errors: Snapshot["errors"],
  ) {
    const lists = await Promise.all(
      repositories.map(async (repository) => {
        try {
          const [{ rows, partial }, login] = await Promise.all([
            issueLists(repository),
            me(),
          ]);
          const mine = new Set<string>();
          const tasks = rows.map((row) => {
            const task = toIssueTask(row, repository, login);
            if (isMine(row, login)) mine.add(task.id);
            return task;
          });
          return { repository, tasks, mine, partial };
        } catch (error) {
          errors.githubTasks ??= listProblem(error, repository);
        }
      }),
    );
    return lists.filter((list) => !!list);
  }
  async function readSources(
    agentTaskIds: string[] = [],
    hints?: AgentHints,
    projects: Pick<DuckyProject, "tasks" | "repository">[] = [],
  ): Promise<Omit<Snapshot, "agents">> {
    const errors: Snapshot["errors"] = {};
    const [assignments, githubRows, issueRows, crashRows, anrRows] =
      await Promise.all([
        assigned().catch((error: unknown) => {
          errors.asana =
            error instanceof RestrictedTask
              ? error.message
              : "Check asana-cli, Keychain access and DUCKY_ASANA_WORKSPACE.";
          return undefined;
        }),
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
        crashes().catch(() => {
          errors.vitals = "Check android-vitals, uv and Play ADC access.";
          return [];
        }),
        anrs().catch(() => {
          errors.vitals = "Check android-vitals, uv and Play ADC access.";
          return [];
        }),
      ]);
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
    const tasks = await withLinked(
      [
        ...(await withRelations(related, assignments?.listed ?? [])),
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
      assignments,
      errors,
    );
    if (assignments?.partial)
      errors.asana ??=
        "Some sections could not be read. The list may include Meta tasks.";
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
    return {
      tasks: await withoutClosedPRs(tasks, githubRows),
      prs: githubRows,
      issues,
      errors,
      taskRepositories: issueRows.map((list) => list.repository.toLowerCase()),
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
    kind: AsanaKind = "project",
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

  async function issueTasks(repository: string) {
    const [{ rows, partial }, login] = await Promise.all([
      issueLists(repository),
      me().catch(() => undefined),
    ]);
    return {
      listed: rows.map((row): Listed => ({
        task: toIssueTask(row, repository, login),
      })),
      partial,
    };
  }

  const teamPrs = byKey((repository) => github(read, repository, true), 60);
  const projectTasks = byKey(
    async (key) => {
      const [source, id, repository] = key.split(":");
      const kind = asanaKind.parse(source);
      await getAsanaProject(id, kind);
      return readTree(read, kind, id, await workspace(), repository);
    },
    300,
    (tree) => tree.partial,
  );

  const treeKey = (
    { kind, id }: Extract<TaskSource, { tracker: "asana" }>,
    repository: string,
  ) => [kind, id, validRepository(repository) ? repository : ""].join(":");

  // For a planned start, which must not rely on an older list.
  function forgetTasks(source: TaskSource, repository: string) {
    if (source.tracker === "asana")
      projectTasks.forget(treeKey(source, repository));
    else issueLists.forget(repository);
  }

  async function readProjectSources(
    source: TaskSource,
    repository: string,
    assignmentTaskIds: string[] = [],
    hints?: Pick<AgentHints, "branches" | "prNumbers">,
  ) {
    const errors: Snapshot["errors"] = {};
    const valid = validRepository(repository);
    if (!valid) errors.github = "Invalid GitHub repository.";
    const [list, prs] = await Promise.all([
      (source.tracker === "asana"
        ? projectTasks(treeKey(source, repository))
        : issueTasks(repository)
      ).catch((error: unknown) => {
        errors[taskErrors[source.tracker]] =
          error instanceof RestrictedTask
            ? error.message
            : source.tracker === "asana"
              ? "Check Asana " + source.kind + " access and workspace."
              : listProblem(error, repository);
        return undefined;
      }),
      valid
        ? teamPrs(repository).catch(() => {
            errors.github = "Check access to the selected GitHub repository.";
            return [];
          })
        : [],
    ]);
    const own = await withRelations(related, list?.listed ?? []);
    const all =
      list && assignmentTaskIds.length
        ? await withLinked(
            own,
            assignmentTaskIds,
            source.tracker === "asana"
              ? { workspaceId: await workspace(), repository }
              : undefined,
            errors,
          )
        : own;
    const tasks = await withoutClosedPRs(all, prs);
    if (list?.partial)
      errors[taskErrors[source.tracker]] ??=
        source.tracker === "asana"
          ? "Some subtasks could not be loaded. The list is incomplete."
          : limited(repository);
    const taskIds = new Set(tasks.map((t) => t.id));
    const urls = new Set(tasks.flatMap((t) => t.prUrls ?? []));
    const numbers = new Set(hints?.prNumbers);
    const chosen = prs.filter(
      (pr) =>
        // The project is the repository.
        source.tracker === "github" ||
        numbers.has(pr.number) ||
        (pr.branch && hints?.branches.includes(pr.branch)) ||
        urls.has(pr.url.toLowerCase()) ||
        pr.taskIds.some((id) => taskIds.has(id)),
    );
    const authors = new Map(chosen.map((pr) => [pr.url, pr.author]));
    const login = chosen.some((pr) => pr.author)
      ? await me().catch(() => {
          errors.githubAccount =
            "Ducky cannot tell which pull requests are yours. Check gh auth status.";
          return undefined;
        })
      : undefined;
    return {
      tasks,
      prs: (await resolvePRs(chosen)).map((pr) => ({
        ...pr,
        mine: wrote(authors.get(pr.url), login),
      })),
      errors,
    };
  }
  return {
    checkIssues: (repository: string) => requireIssues(read, repository),
    readCommenter: (repository: string) => commenterOf(read, repository),
    readSources,
    readTrace,
    searchAsanaProjects,
    getAsanaProject,
    readProjectSources,
    forgetTasks,
    readTaskDetail,
    readOpenPR,
    readBranchPRs,
    readPRState,
    readMerge,
    readBranch,
    readTaskPRs,
    readPublished: (
      repository: string,
      wanted: { heads: string[]; branches: string[]; pushes: Push[] },
    ) => published(read, repository, wanted),
  };
}

export const {
  checkIssues,
  readCommenter,
  readSources,
  readTrace,
  searchAsanaProjects,
  getAsanaProject,
  readProjectSources,
  forgetTasks,
  readTaskDetail,
  readOpenPR,
  readBranchPRs,
  readPRState,
  readMerge,
  readBranch,
  readTaskPRs,
  readPublished,
} = createSources(run);
