import { z } from "zod";
import { repositoryOf, taskPRs } from "../../shared/links.ts";
import {
  asanaKind,
  type AsanaKind,
  type AsanaSource,
  type PR,
  type Snapshot,
  type Task,
} from "../../shared/schema.ts";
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
  readTree,
  taskFields,
  taskSchema,
  toTask,
} from "./asana.ts";
import { byKey, cached, remember, type Cached } from "./cache.ts";
import {
  github,
  matchesRepo,
  prFields,
  pullRequest,
  repository,
  resolvePRs,
  toPR,
  validRepository,
} from "./github.ts";
import { issues, summary } from "./play-console.ts";
import { run, type Read } from "./run.ts";

export type AgentHints = {
  prNumbers: number[];
  prUrls: string[];
  branches: string[];
};

export function createSources(read: Read) {
  const workspace = cached(() => asanaWorkspace(read), 300);
  const repo = cached(() => repository(read), 60);
  const tasks = cached(
    async () =>
      myTasks(read, await workspace(), await repo().catch(() => undefined)),
    300,
    (list) => list.partial,
  );
  const prs = cached(
    async () => resolvePRs(await github(read, await repo())),
    60,
  );
  const linked = new Map<string, Cached<Task | undefined>>();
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
    return {
      ...toTask(data, repository),
      linkedOnly: true,
    };
  }
  async function appendLinked(
    rows: Task[],
    candidates: string[],
    workspaceId: string,
    repository: string | undefined,
    errors: Snapshot["errors"],
  ) {
    const known = new Set(rows.map((t) => t.id));
    const ids = [...new Set(candidates)]
      .filter((id) => gid.safeParse(id).success && !known.has(id))
      .slice(0, 64);
    const now = Date.now();
    for (const [key, entry] of linked)
      if (entry.expires <= now) linked.delete(key);
    // Limit each refresh even if lookups finish while other tabs are polling.
    let available = 8 - inFlight;
    let restricted: string | undefined;
    let failed = false;
    const extra = await Promise.all(
      ids.map((id) => {
        const key = workspaceId + ":" + (repository ?? "") + ":" + id;
        if (!linked.has(key) && available) {
          available--;
          inFlight++;
          const value = linkedTask(id, workspaceId, repository).finally(() => {
            inFlight--;
          });
          if (linked.size >= 128) linked.delete(linked.keys().next().value!);
          linked.set(key, remember(value, 300));
        }
        return linked.get(key)?.value.catch((error: unknown) => {
          if (error instanceof RestrictedTask) restricted = error.message;
          else failed = true;
        });
      }),
    );
    if (restricted) {
      errors.asana = restricted;
      rows.length = 0;
      return;
    }
    for (const task of extra) if (task) rows.push(task);
    if (failed) errors.asana = "Some linked tasks could not be loaded.";
  }
  async function readTaskDetail(
    id: string,
    repository?: string,
  ): Promise<Task> {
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
      return toPR(read, repository, row, false);
  }
  async function readPRState(url: string) {
    const row = z
      .object({ state: z.enum(["MERGED", "CLOSED", "OPEN"]) })
      .parse(await read("gh", ["pr", "view", url, "--json", "state"]));
    return row.state;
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
  async function readSources(
    agentTaskIds: string[] = [],
    hints?: AgentHints,
  ): Promise<Omit<Snapshot, "agents">> {
    const errors: Snapshot["errors"] = {};
    const [assignments, githubRows, crashRows, anrRows] = await Promise.all([
      tasks().catch((error: unknown) => {
        errors.asana =
          error instanceof RestrictedTask
            ? error.message
            : "Check asana-cli, Keychain access and DUCKY_ASANA_WORKSPACE.";
        return undefined;
      }),
      prs().catch(() => {
        errors.github = "Check the GitHub origin and gh authentication.";
        return [];
      }),
      crashes().catch(() => {
        errors.vitals = "Check android-vitals, uv and Play ADC access.";
        return [];
      }),
      anrs().catch(() => {
        errors.vitals = "Check android-vitals, uv and Play ADC access.";
        return [];
      }),
    ]);
    const asanaRows = assignments?.rows.slice() ?? [];
    if (assignments) {
      const prTasks = new Set(githubRows.flatMap((pr) => pr.taskIds ?? []));
      const agentPrTasks = githubRows
        .filter(
          (pr) =>
            hints?.prNumbers.includes(pr.number) ||
            hints?.prUrls.includes(pr.url) ||
            (!pr.isCrossRepository && hints?.branches.includes(pr.branch)),
        )
        .flatMap((pr) => pr.taskIds ?? []);
      await appendLinked(
        asanaRows,
        [
          ...agentTaskIds.filter((id) => prTasks.has(id)),
          ...agentPrTasks,
          ...agentTaskIds,
          ...prTasks,
        ],
        assignments.workspaceId,
        assignments.repository,
        errors,
      );
      if (assignments.partial)
        errors.asana ??=
          "Some sections could not be read. The list may include Meta tasks.";
    }
    const issues = [...crashRows, ...anrRows];
    for (const id of reports.keys())
      if (!issues.some((i) => i.id === id)) reports.delete(id);
    for (const issue of issues)
      if (!reports.has(issue.id))
        reports.set(
          issue.id,
          cached(() => summary(read, issue), 300),
        );
    return { tasks: asanaRows, prs: githubRows, issues, errors };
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

  async function readProjectSources(
    id: string,
    repository: string,
    kind: AsanaKind = "project",
    assignmentTaskIds: string[] = [],
    hints?: Pick<AgentHints, "branches" | "prNumbers">,
  ) {
    const errors: Snapshot["errors"] = {};
    const valid = validRepository(repository);
    if (!valid) errors.github = "Invalid GitHub repository.";
    const [tree, prs] = await Promise.all([
      projectTasks(
        kind + ":" + gid.parse(id) + ":" + (valid ? repository : ""),
      ).catch((error: unknown) => {
        errors.asana =
          error instanceof RestrictedTask
            ? error.message
            : "Check Asana " + kind + " access and workspace.";
        return { tasks: [], partial: false };
      }),
      valid
        ? teamPrs(repository).catch(() => {
            errors.github = "Check access to the selected GitHub repository.";
            return [];
          })
        : [],
    ]);
    const tasks = tree.tasks.slice();
    if (assignmentTaskIds.length && !errors.asana)
      await appendLinked(
        tasks,
        assignmentTaskIds,
        await workspace(),
        repository,
        errors,
      );
    if (tree.partial && !errors.asana)
      errors.asana =
        "Some subtasks could not be loaded. The list is incomplete.";
    const taskIds = new Set(tasks.map((t) => t.id));
    const urls = new Set(tasks.flatMap((t) => t.prUrls ?? []));
    const numbers = new Set(hints?.prNumbers);
    for (const branch of hints?.branches ?? []) {
      const matches = prs.filter((p) => p.branch === branch);
      if (matches.length === 1) numbers.add(matches[0].number);
    }
    return {
      tasks,
      prs: await resolvePRs(
        prs.filter(
          (pr) =>
            numbers.has(pr.number) ||
            urls.has(pr.url.toLowerCase()) ||
            pr.taskIds.some((id) => taskIds.has(id)),
        ),
      ),
      errors,
    };
  }
  return {
    readSources,
    readTrace,
    searchAsanaProjects,
    getAsanaProject,
    readProjectSources,
    readTaskDetail,
    readOpenPR,
    readPRState,
    readTaskPRs,
  };
}

export const {
  readSources,
  readTrace,
  searchAsanaProjects,
  getAsanaProject,
  readProjectSources,
  readTaskDetail,
  readOpenPR,
  readPRState,
  readTaskPRs,
} = createSources(run);
