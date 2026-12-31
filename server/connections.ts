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
import { type ToolReads } from "./orchestrators/guarded.ts";
import { requestStart } from "./orchestrators/index.ts";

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

// The agents whose request can say what nothing else does.
const isOpen = (a: Agent) => !!a.branch && !a.taskId && !a.prNumber;

export async function requestLinks(
  read: (agentIds: string[]) => Promise<Map<string, string>>,
  agents: Agent[],
  isTask: (id: string) => boolean,
): Promise<References> {
  const refs: References = new Map();
  // Those whose tasks are not in the repository first, because nobody mentions one of them
  // without a reason.
  const named = taskServices().toSorted(
    (a, b) => Number(!!a.repositoryOf) - Number(!!b.repositoryOf),
  );
  const heading = headingOf(named);
  const open = agents.filter(isOpen);
  const requests = await read(open.map((a) => a.id));
  for (const a of open) {
    const prefix = requests.get(a.id);
    if (prefix === undefined) continue;
    const complete =
      prefix.length >= requestStart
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

// The references in the requests that a tool keeps on the computer of the agent.
export async function localReferences(
  tools: ToolReads[],
  agents: Agent[],
  isTask: (id: string) => boolean,
): Promise<References> {
  const refs: References = new Map();
  for (const { firstRequests, id } of tools) {
    const own = agents.filter((a) => a.orchestrator === id && !a.chat);
    if (!firstRequests || !own.length) continue;
    try {
      for (const [agent, ref] of await requestLinks(firstRequests, own, isTask))
        refs.set(agent, ref);
    } catch {
      // A tool can have no record of its conversations here.
    }
  }
  return refs;
}

// Those of these agents, which a launch can have linked since the references were read.
export const referencesOf = (refs: References, agents: Agent[]): References =>
  new Map(
    agents.flatMap((a) => {
      const ref = !a.launchId && isOpen(a) && !a.chat && refs.get(a.id);
      return ref ? [[a.id, ref] as const] : [];
    }),
  );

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
