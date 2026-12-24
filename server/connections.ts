import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  agentPR,
  linksTask,
  normalizedName,
  repositoryOf,
} from "../shared/links.ts";
import { type Agent, type Snapshot } from "../shared/schema.ts";
import { asanaReferences, issueReferences } from "../shared/tasks.ts";

type Reference = { taskId: string } | { prUrl: string };

type References = Map<string, Reference>;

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
    const pull = /github\.com\/[\w.-]+\/[\w.-]+\/pull\//i;
    const find = (references: (text: string) => string[]) => {
      const request = lines.find(
        (l, i) =>
          l.length <= 512 &&
          (i === 0 ||
            /^[-* ]*(?:asana(?: task)?|task|issue)\s*:\s*https:\/\/(?:app\.asana|github)\.com\//i.test(
              l,
            )) &&
          references(l).length,
      );
      return request && { request, tasks: references(prefix) };
    };
    // Each tracker is read alone, so mentioning an issue does not make an Asana
    // request ambiguous. A pull request on the first line wins over an issue.
    const found =
      find(asanaReferences) ??
      (pull.test(line)
        ? undefined
        : find((text) => issueReferences(text).filter(isTask)));
    if (found) {
      if (found.tasks.length === 1 && !pull.test(found.request))
        refs.set(a.id, { taskId: found.tasks[0] });
      continue;
    }
    if (line.length > 512) continue;
    const prs =
      line.match(
        /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*\b/gi,
      ) ?? [];
    if (prs.length === 1 && prs[0]) refs.set(a.id, { prUrl: prs[0] });
  }
  return refs;
}

export function localReferences(
  agents: Agent[],
  isTask: (id: string) => boolean,
): References {
  // The timeline database is Paseo's.
  const known = agents.filter((a) => a.orchestrator === "paseo");
  if (process.env.PASEO_HOST || !known.length) return new Map();
  try {
    const db = new DatabaseSync(
      join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "paseo.db"),
      { readOnly: true },
    );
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

export function connect(data: Snapshot, refs: References): Agent[] {
  return data.agents.map((row): Agent => {
    // Numbers and branch names repeat across repositories.
    const repository = data.sources?.find((s) =>
      s.workspaces.some((w) => w.id === row.workspace?.id),
    )?.repository;
    const agent = {
      ...row,
      prRepository: row.prRepository ?? (row.prNumber ? repository : undefined),
    };
    const ref = refs.get(agent.id);
    const requestPR =
      ref && "prUrl" in ref
        ? data.prs.find((p) => p.url.toLowerCase() === ref.prUrl.toLowerCase())
        : undefined;
    const taskId =
      agent.taskId ?? (ref && "taskId" in ref ? ref.taskId : undefined);
    if (taskId)
      return {
        ...agent,
        taskId,
        taskLinks: [{ taskId, via: agent.taskId ? "agent" : "request" }],
      };
    const titleMatches =
      agent.branch && !agent.prNumber && !ref
        ? data.tasks.filter(
            (t) => normalizedName(t.title) === normalizedName(agent.title),
          )
        : [];
    if (titleMatches.length === 1)
      return {
        ...agent,
        taskLinks: [{ taskId: titleMatches[0].id, via: "name" }],
      };
    const canInfer =
      agent.branch &&
      !ref &&
      !agent.prNumber &&
      // An agent that names its PR, such as a reviewer, does not own the branch.
      !data.agents.some(
        (a) => a.id !== agent.id && a.branch === agent.branch && !a.prNumber,
      );
    const branchPRs = canInfer
      ? data.prs.filter(
          (pr) =>
            pr.isCrossRepository === false &&
            pr.branch === agent.branch &&
            (!repository || repositoryOf(pr.url) === repository.toLowerCase()),
        )
      : [];
    const pr =
      requestPR ??
      agentPR(agent, data.prs) ??
      (branchPRs.length === 1 ? branchPRs[0] : undefined);
    if (!pr) return { ...agent, taskLinks: [] };
    const via = requestPR ? "request" : agent.prNumber ? "title" : "branch";
    const ids = new Set(pr.taskIds ?? (pr.taskId ? [pr.taskId] : []));
    for (const task of data.tasks) if (linksTask(pr, task)) ids.add(task.id);
    return {
      ...agent,
      prNumber: pr.number,
      prRepository: repositoryOf(pr.url) ?? agent.prRepository,
      prVia: via,
      taskLinks: Array.from(ids, (taskId) => ({ taskId, via })),
    };
  });
}
