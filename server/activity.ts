import { agentOutcome, prNeeds } from "../shared/attention.ts";
import { repositoryOf } from "../shared/links.ts";
import { type Activity, type ActivityKind } from "../shared/schema/activity.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { planItem } from "../shared/plans.ts";
import { listKey, taskName } from "../shared/tasks.ts";
import {
  followedAs,
  handlesConflicts,
  needsLook,
  reviewedTogether,
  runItem,
} from "../shared/workflows.ts";

// What the previous refresh showed. Stored, so a restart repeats nothing.
export type Seen = {
  agents: Record<string, ActivityKind | "">;
  prs: Record<
    string,
    {
      title: string;
      url: string;
      number: number;
      kinds: ActivityKind[];
      // Absent while nobody knows, and in what older versions stored.
      conflicts?: boolean;
    }
  >;
  tasks: string[];
  // The task lists that were read before. Older versions stored none, or "asana"
  // for all of Asana.
  lists?: string[];
  // The plans that needed the owner, and those that Ducky started.
  plans?: { attention: string[]; started: string[] };
  // The workflows that ended, and those of them whose task was ready.
  workflows?: string[];
  ready?: string[];
};

export type Found = Omit<Activity, "id" | "at">;

// Matches the key that the page gives to the same card.
const prKey = (pr: PR) => (repositoryOf(pr.url) ?? "") + "#" + pr.number;

const recently = 10 * 60 * 1000;

const taskLimit = 5000;

const startLimit = 1000;

// Only for the agents that no tool lists now.
const agentLimit = 1000;

// A source that failed says nothing about its items, so they stay as they were.
export async function compare(
  seen: Seen | undefined,
  data: Snapshot,
  closedAs: (url: string) => Promise<"MERGED" | "CLOSED" | "OPEN">,
): Promise<{ seen: Seen; found: Found[] }> {
  const found: Found[] = [];
  const listed = new Set(data.agents.map((a) => a.id));
  const missing = Object.entries(seen?.agents ?? {}).filter(
    ([id]) => !listed.has(id),
  );
  const silent = !!data.errors.paseo || !!data.errors.orca;
  const next: Seen = {
    agents: silent ? Object.fromEntries(missing.slice(-agentLimit)) : {},
    prs: {},
    tasks: seen?.tasks ?? [],
  };
  const ended = (data.workflows?.runs ?? []).filter(
    (run) => run.state.kind !== "waiting",
  );
  next.workflows = ended.map((run) => run.id);
  next.ready = ended.flatMap(({ id, state }) =>
    state.kind === "ready" ? [id] : [],
  );
  // A task that was ready can stop later, when its conflicts cannot be solved.
  const told = (id: string) =>
    seen?.workflows?.includes(id) &&
    (!seen.ready?.includes(id) || next.ready!.includes(id));
  // Its notification is also about the conflicts that it could not solve.
  const gaveUp = new Set(
    ended
      .filter(
        (run) =>
          needsLook(run) &&
          !told(run.id) &&
          run.state.kind === "stopped" &&
          run.state.step === "conflicts",
      )
      .map((run) => run.pull?.url.toLowerCase()),
  );
  // One reviewer speaks for the others of its workflow, first of all one that failed.
  const reviewers = new Map<string, Found>();
  for (const agent of data.agents) {
    // Stored even when it is cleared, so showing the agent again is not news.
    const need = agentOutcome(agent);
    // A question needs the owner, also in a workflow.
    const followed =
      need === "agent-waiting"
        ? undefined
        : followedAs(agent, data.workflows?.runs, data.assignments);
    const together =
      need === "agent-waiting" || followed
        ? undefined
        : reviewedTogether(agent, data);
    if (followed === "next" || together?.goesOn) {
      // Still news if the workflow then waits for the owner, or once the others ended.
      next.agents[agent.id] = "";
      continue;
    }
    const before = seen?.agents[agent.id];
    next.agents[agent.id] = need ?? "";
    // Enabling a project reveals agents that finished long ago.
    const news =
      before === undefined
        ? Date.now() - Date.parse(agent.updatedAt) < recently
        : before !== need;
    if (!seen || !need || !news || followed || agent.cleared) continue;
    const { id, title } = agent;
    const item: Found = { kind: need, item: "Agent:" + id, title };
    if (!together) found.push(item);
    else if (need === "agent-failed" || !reviewers.has(together.run))
      reviewers.set(together.run, item);
  }
  found.push(...reviewers.values());
  for (const pr of data.prs) {
    const item = prKey(pr);
    const kinds: ActivityKind[] = [
      ...prNeeds(pr),
      ...(pr.review === "approved" ? (["pr-approved"] as const) : []),
    ];
    const before = seen?.prs[item];
    next.prs[item] = {
      title: pr.title,
      url: pr.url,
      number: pr.number,
      kinds,
      conflicts: pr.conflicts ?? before?.conflicts,
    };
    if (!seen) continue;
    for (const kind of kinds) {
      const news = !before
        ? // A PR seen for the first time may have failed days ago.
          kind === "pr-requested"
        : kind === "pr-conflicts"
          ? // A first answer can be about an old conflict.
            before.conflicts === false &&
            !handlesConflicts(pr, data) &&
            !gaveUp.has(pr.url.toLowerCase())
          : !before.kinds.includes(kind);
      if (news) found.push({ kind, item, title: pr.title, url: pr.url });
    }
  }
  for (const [item, pr] of Object.entries(seen?.prs ?? {})) {
    if (next.prs[item]) continue;
    const state = data.errors.github
      ? undefined
      : await closedAs(pr.url).catch(() => undefined);
    if (!state) next.prs[item] = pr;
    else if (state !== "OPEN")
      found.push({
        kind: state === "MERGED" ? "pr-merged" : "pr-closed",
        item,
        title: pr.title,
        url: pr.url,
      });
  }
  // The first list of a source says nothing new, even when it is empty.
  const before = seen?.lists ?? [];
  const lists = Object.entries(data.taskLists ?? {});
  const listsOf = (taskId: string) =>
    lists.flatMap(([list, ids]) => (ids.includes(taskId) ? [list] : []));
  // Linking a project again starts over.
  const linked = new Set(data.projects?.map(listKey));
  next.lists = [
    ...new Set([
      ...before.filter((list) => linked.has(list)),
      ...lists.map(([list]) => list),
    ]),
  ];
  const known = new Set(next.tasks);
  const added = data.tasks.filter(
    (t) => !known.has(t.id) && listsOf(t.id).length,
  );
  for (const task of added)
    if (listsOf(task.id).some((list) => before.includes(list)))
      found.push({
        kind: "task-added",
        item: "Task:" + task.id,
        title: task.title,
        url: task.url || undefined,
      });
  next.tasks = [...next.tasks, ...added.map((t) => t.id)].slice(-taskLimit);
  const plans = seen?.plans ?? { attention: [], started: [] };
  const needing = (data.plans?.list ?? []).filter(
    (plan) => plan.state.kind !== "waiting",
  );
  const started = (data.assignments ?? []).filter(
    (a) =>
      a.planned &&
      a.status === "started" &&
      !plans.started.includes(a.requestId),
  );
  if (seen) {
    for (const { id, title } of needing)
      if (!plans.attention.includes(id))
        found.push({ kind: "plan-attention", item: planItem(id), title });
    for (const { requestId, taskId, prNumber } of started)
      found.push({
        kind: "plan-started",
        item: planItem(requestId),
        title:
          data.tasks.find((t) => t.id === taskId)?.title ??
          (taskId ? taskName(taskId) : "PR #" + prNumber),
      });
  }
  next.plans = {
    attention: needing.map((plan) => plan.id),
    started: [...plans.started, ...started.map((a) => a.requestId)].slice(
      -startLimit,
    ),
  };
  if (seen)
    for (const { id, pull, state, title } of ended.filter(needsLook))
      if (!told(id))
        found.push({
          kind: state.kind === "ready" ? "workflow-ready" : "workflow-stopped",
          item: runItem(id),
          title,
          url: pull?.url,
        });
  return { seen: next, found };
}
