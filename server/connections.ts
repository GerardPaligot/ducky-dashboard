import { type DatabaseSync } from "node:sqlite";
import {
  agentPR,
  linksTask,
  normalizedName,
  onBranch,
  repositoryOf,
} from "../shared/links.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { codeServices, taskServices } from "../services/index.ts";
import { openTimeline } from "./orchestrators/timeline.ts";

type Reference = { taskId: string } | { prUrl: string };

type References = Map<string, Reference>;

type TaskVia = NonNullable<Agent["taskLinks"]>[number]["via"];

const escaped = (text: string) => text.replace(/[^\w\s]/g, "\\$&");

// A line that names the task of a request, such as "Task: https://...".
function headingOf(all: ReturnType<typeof taskServices>) {
  const names = all.flatMap((s) => (s.repositoryOf ? [] : escaped(s.label)));
  const sites = all.map((s) => escaped(s.home));
  return RegExp(
    `^[-* ]*(?:(?:${names.join("|")})(?: task)?|task|issue)\\s*:\\s*(?:${sites.join("|")})`,
    "i",
  );
}

export function requestLinks(
  db: DatabaseSync,
  agents: Agent[],
  isTask: (id: string) => boolean,
): References {
  // The CLI truncates auto-generated titles before the task ID. Read only the
  // first request prefix for this checkout, never later messages or tool output.
  const first = db.prepare(`
    SELECT substr(json_extract(row, '$.item.text'), 1, 1025) AS prefix
    FROM timeline_rows
    WHERE scope_id = (SELECT id FROM timeline_scopes WHERE agent_id = ? AND subagent_id IS NULL)
      AND retired_by IS NULL AND item_type = 'user_message'
    ORDER BY seq_start LIMIT 1`);
  const refs: References = new Map();
  // Those whose tasks are not in the repository first, because nobody mentions one of them
  // without a reason.
  const named = taskServices().sort(
    (a, b) => Number(!!a.repositoryOf) - Number(!!b.repositoryOf),
  );
  const heading = headingOf(named);
  for (const a of agents) {
    if (!a.branch || a.taskId || a.prNumber) continue;
    const prefix = first.get(a.id)?.prefix;
    if (typeof prefix !== "string") continue;
    const complete =
      prefix.length >= 1025
        ? prefix.slice(0, prefix.lastIndexOf("\n") + 1)
        : prefix;
    const lines = complete.trimStart().split(/\r?\n/, 5);
    const line = lines[0];
    const hasPull = (text: string) =>
      codeServices().some(({ pull }) => pull.isIn(text));
    const find = (references: (text: string) => string[]) => {
      const request = lines.find(
        (l, i) =>
          l.length <= 512 &&
          (i === 0 || heading.test(l)) &&
          references(l).length,
      );
      return request && { request, tasks: references(prefix) };
    };
    // Each service is read alone, so mentioning a task of one does not make the request for
    // another ambiguous. A pull request on the first line wins over a task that a mention
    // does not mean.
    let found: ReturnType<typeof find>;
    for (const service of named)
      found ??=
        service.repositoryOf && hasPull(line)
          ? undefined
          : find((text) => service.references(text).filter(isTask));
    if (found) {
      if (found.tasks.length === 1 && !hasPull(found.request))
        refs.set(a.id, { taskId: found.tasks[0] });
      continue;
    }
    if (line.length > 512) continue;
    const prs = codeServices().flatMap(({ pull }) => pull.references(line));
    if (prs.length === 1 && prs[0]) refs.set(a.id, { prUrl: prs[0] });
  }
  return refs;
}

export function localReferences(
  agents: Agent[],
  isTask: (id: string) => boolean,
): References {
  // The timeline database is Paseo's.
  const known = agents.filter((a) => a.orchestrator === "paseo" && !a.chat);
  if (process.env.PASEO_HOST || !known.length) return new Map();
  try {
    const db = openTimeline();
    try {
      return requestLinks(db, known, isTask);
    } finally {
      db.close();
    }
  } catch {
    // Older daemons and remote-only setups may have no local timeline index.
    return new Map();
  }
}

export function connect(
  data: Snapshot,
  refs: References,
  // The agents that Ducky started. The launch ID of another one can come from the branch
  // of its worktree.
  started: ReadonlySet<string | null>,
): Agent[] {
  return data.agents.map((row): Agent => {
    if (row.chat) return row;
    // Numbers and branch names repeat across repositories.
    const repository = data.sources?.find((s) =>
      s.workspaces.some((w) => w.id === row.workspace?.id),
    )?.repository;
    const ref = refs.get(row.id);
    const agent = {
      ...row,
      taskId: row.taskId ?? (ref && "taskId" in ref ? ref.taskId : undefined),
      prRepository: row.prRepository ?? (row.prNumber ? repository : undefined),
    };
    const requestPR =
      ref && "prUrl" in ref
        ? data.prs.find((p) => p.url.toLowerCase() === ref.prUrl.toLowerCase())
        : undefined;
    const named = requestPR ?? agentPR(agent, data.prs);
    const namedVia = requestPR ? "request" : "title";
    const branchPRs = data.prs.filter((pr) => onBranch(agent, pr));
    // The first reason to link a task wins.
    const links = new Map<string, TaskVia>();
    const link = (id: string, via: TaskVia) => {
      if (!links.has(id)) links.set(id, via);
    };
    const linkTasks = (pr: PR, via: TaskVia) => {
      for (const id of pr.taskIds ?? (pr.taskId ? [pr.taskId] : []))
        link(id, via);
      for (const task of data.tasks)
        if (linksTask(pr, task)) link(task.id, via);
    };
    if (agent.taskId) link(agent.taskId, row.taskId ? "agent" : "request");
    if (named) linkTasks(named, namedVia);
    for (const pr of branchPRs) linkTasks(pr, "branch");
    const titleMatches =
      agent.branch &&
      !agent.taskId &&
      !agent.prNumber &&
      !ref &&
      // Ducky chose its name, which can be the one of a job.
      !started.has(agent.id)
        ? data.tasks.filter(
            (t) => normalizedName(t.title) === normalizedName(agent.title),
          )
        : [];
    if (titleMatches.length === 1) link(titleMatches[0].id, "name");
    const pr = named ?? branchPRs[0];
    return {
      ...agent,
      ...(pr && {
        prNumber: pr.number,
        prRepository: repositoryOf(pr.url) ?? agent.prRepository,
        prVia: named ? namedVia : "branch",
      }),
      branchPRs: branchPRs.length ? branchPRs.map((p) => p.url) : undefined,
      taskLinks: Array.from(links, ([taskId, via]) => ({ taskId, via })),
    };
  });
}
