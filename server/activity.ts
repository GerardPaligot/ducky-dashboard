import { orchestratorId } from "../shared/schema/tools.ts";
import { agentOutcome, prNeeds } from "../shared/attention.ts";
import {
  asksOwner,
  designItem,
  needsReview,
  speaksFor,
} from "../shared/designs.ts";
import { askingBlock } from "../shared/blocked.ts";
import {
  describeCompletion,
  endedAgents,
  lastJudged,
  resultItem,
} from "../shared/completions.ts";
import { checkState, lastCheck } from "../shared/final.ts";
import { healthItem } from "../shared/health.ts";
import { pullsProblem, repositoryOf } from "../shared/links.ts";
import { type Activity, type ActivityKind } from "../shared/schema/activity.ts";
import { type Block } from "../shared/schema/blocks.ts";
import { type Check } from "../shared/schema/checks.ts";
import { type Health } from "../shared/schema/health.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { planItem } from "../shared/plans.ts";
import { accountKey } from "../shared/quotas.ts";
import { splitItem, splitNeeds, splitSpeaksFor } from "../shared/splits.ts";
import { needsOwner, roadmapItem } from "../shared/roadmaps.ts";
import { listKey, taskName, taskUrl } from "../shared/tasks.ts";
import { toolItem, toolName } from "../shared/tool-names.ts";
import { noNews, type OpenNews } from "./open-news.ts";
import { waitingForAccount, waitingForTool } from "../shared/waiting.ts";
import { handlesConflicts } from "../shared/workflows-conflicts.ts";
import {
  finalAnswer,
  followedAs,
  waitsHere,
  lacksProject,
  needsLook,
  reviewedTogether,
} from "../shared/workflows-runs.ts";
import { runItem } from "../shared/workflows-words.ts";

// `told` once the owner knows that it is red. The others that are red are known to Ducky
// only, because somebody else caused it or it was red before Ducky looked.
type SeenHealth = "green" | "untested" | "broken" | "told";

// What the previous refresh showed. Stored, so a restart repeats nothing.
export type Seen = {
  agents: Record<string, ActivityKind | "">;
  // Those of them whose end had no news of its own, because a workflow or newer work spoke
  // for it. Absent in what older versions stored.
  quiet?: string[];
  prs: Record<
    string,
    {
      title: string;
      url: string;
      number: number;
      kinds: ActivityKind[];
      // Absent while nobody knows, and in what older versions stored.
      conflicts?: boolean;
      // Which answer had it: the one of the tasks at work, of an open project, or of the
      // reviews. Absent in what older versions stored.
      from?: PullFrom;
    }
  >;
  tasks: string[];
  // The task lists that were read before. Older versions stored none, or the name of a
  // service for all of its lists.
  lists?: string[];
  // The plans that needed the owner, and those that Ducky started.
  plans?: { attention: string[]; started: string[] };
  // The checkouts whose workflows wait for the owner, until their projects are back.
  projects?: string[];
  // The workflows that ended, and those of them whose task was ready.
  workflows?: string[];
  // When each of them ended. Absent in what older versions stored.
  endings?: Record<string, string | undefined>;
  ready?: string[];
  // The workflows whose pull request Ducky merged. Absent in what older versions stored.
  merged?: string[];
  // The questions about blocked agents that the owner was told about. Absent in what older
  // versions stored.
  asking?: string[];
  // The results that the owner was told about, and the tasks that Ducky completed. Absent in
  // what older versions stored.
  results?: string[];
  // How each default branch was, by its item. Absent in what older versions stored.
  health?: Record<string, SeenHealth>;
  // The designs that the owner was told about, until their designers work again.
  designs?: string[];
  // The proposals and the steps that the owner was told about. Absent in what older
  // versions stored.
  roadmaps?: { proposed: string[]; attention: string[] };
  // What each split needed the owner for, with its ID. Absent in what older versions stored.
  splits?: string[];
  // The accounts that work waits for, once the owner was told, and the time in milliseconds
  // when the next wait is news again. Absent in what older versions stored.
  quotas?: Record<string, number>;
  // The tools that work waits for, once the owner was told. Absent in what older versions
  // stored.
  tools?: string[];
  // When the last update that went back to the previous version failed, once the owner
  // was told. `observe` keeps it.
  update?: string;
};

export type Found = Omit<Activity, "id" | "at">;

type PullFrom = "work" | "open" | "review";

// What no answer about the tasks at work has.
export type News = {
  // Of the projects whose page is open.
  open: OpenNews;
  // The default branches that a merge of a task at work asked about just now.
  merged: Health[];
  // Absent without the request for the reviews.
  reviewed?: Reviewed;
};

export type Reviewed = {
  // The pull requests that only this request has.
  added: Set<string>;
  // It answered at least once, so a review that it does not have is gone.
  read: boolean;
};

// Matches the key that the page gives to the same card.
const prKey = (pr: PR) => (repositoryOf(pr.url) ?? "") + "#" + pr.number;

const recently = 10 * 60 * 1000;

const taskLimit = 5000;

const startLimit = 1000;

// Only for the agents that no tool lists now.
const agentLimit = 1000;

// A tool can move a reset by some seconds.
const resetMoves = 10 * 60 * 1000;

// Without a reset, the owner hears again of an account that nothing waited for since a day.
const withoutReset = 24 * 60 * 60 * 1000;

// What the owner reads about a merge: what was decided without them.
const detailOf = ({ answer }: Check) =>
  answer?.decisions?.length ? answer.decisions.join(" ") : answer?.reason;

// What a new answer about a default branch changes, and what to tell the owner. From the
// first red commit to the next one that passed, the owner hears of it once.
function followHealth(
  before: SeenHealth | undefined,
  { repository, branch, state, url }: Health,
): { now: SeenHealth; news?: Found } {
  const item = { item: healthItem(repository), title: repository, url };
  switch (state.kind) {
    case "none":
      return { now: "green" };
    case "passed":
      return {
        now: "green",
        news: before === "told" ? { kind: "main-passed", ...item } : undefined,
      };
    // It says nothing yet, unless nothing was known before.
    case "running":
      return { now: before ?? (state.red ? "broken" : "green") };
    default: {
      const { kind, since } = state;
      // A change can break what was only not tested before.
      const isNew =
        before === "green" || (before === "untested" && kind === "broken");
      if (!isNew) return { now: before ?? kind };
      if (!since.mine) return { now: kind };
      return {
        now: "told",
        news: {
          ...{ kind: `main-${kind}`, ...item },
          detail: `${branch}, since ${since.number ? `#${since.number} ` : ""}${since.title}`,
        },
      };
    }
  }
}

// The branches of a repository that nothing reads are forgotten, but for one that the
// owner knows to be red. It stays until an answer that passed.
function followHealths(
  seen: Seen | undefined,
  { open, merged }: News,
  found: Found[],
) {
  const here = new Set(open.projects.map((p) => healthItem(p.repository)));
  const next: NonNullable<Seen["health"]> = Object.fromEntries(
    Object.entries(seen?.health ?? {}).filter(
      ([item, value]) => value === "told" || here.has(item),
    ),
  );
  // A merge saw it, so a broken branch that holds it is news also without a look before.
  const answers = [
    ...open.health.map((health) => ({ health, unknown: undefined })),
    ...merged.map((health) => ({ health, unknown: "green" as const })),
  ];
  for (const { health, unknown } of answers) {
    if (health.late) continue;
    const item = healthItem(health.repository);
    const before = next[item] ?? seen?.health?.[item] ?? unknown;
    const { now, news } = followHealth(before, health);
    next[item] = now;
    if (seen && news) found.push(news);
  }
  return next;
}

// A source that failed says nothing about its items, so they stay as they were.
export async function compare(
  seen: Seen | undefined,
  data: Snapshot,
  closedAs: (url: string) => Promise<"MERGED" | "CLOSED" | "OPEN">,
  // The projects whose problem goes on, also when a page cannot tell now.
  inDoubt: Pick<DuckyProject, "sourceId" | "repository">[] = [],
  news: News = { open: noNews(), merged: [] },
): Promise<{ seen: Seen; found: Found[] }> {
  const { open } = news;
  const found: Found[] = [];
  const listed = new Set(data.agents.map((a) => a.id));
  const missing = Object.entries(seen?.agents ?? {}).filter(
    ([id]) => !listed.has(id),
  );
  const doubted = [
    ...inDoubt,
    ...(data.projects ?? []).filter((p) => p.outage?.blocked),
  ];
  const repositories = new Set(doubted.map((p) => p.repository.toLowerCase()));
  // A project that is not found hides its agents too.
  const silent =
    orchestratorId.options.some((tool) => data.errors[tool]) ||
    doubted.length > 0;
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
  next.endings = Object.fromEntries(
    ended.map(({ id, state }) => [id, "at" in state ? state.at : undefined]),
  );
  // One that the owner resumed can end again before this sees it wait. A task that was
  // ready can stop later, when its conflicts cannot be solved.
  const told = (id: string) =>
    seen?.workflows?.includes(id) &&
    (!seen.endings?.[id] || seen.endings[id] === next.endings![id]) &&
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
  // The pull requests that Ducky merged, or asked the code service to merge. The news of
  // a merge is then the one of its workflow, which says why.
  const merges = (data.workflows?.runs ?? []).flatMap((run) => {
    const last = lastCheck(run);
    const at = last && checkState(last);
    if (at?.kind === "merging" && !run.dismissed) return { run, done: false };
    return at?.kind === "merged" && at.by === "ducky"
      ? { run, done: true, detail: detailOf(last!) }
      : [];
  });
  const mergeOf = (url: string) =>
    merges.find((m) => m.run.pull?.url.toLowerCase() === url.toLowerCase());
  // An answer that could not be sent asks once more.
  const keyOf = ({ events, id }: Block) => `${id} ${events.length}`;
  const asking = [
    ...(data.workflows?.runs ?? []).flatMap((run) => {
      const about = { item: runItem(run.id), title: run.title };
      const { pull, state } = run;
      // One that waits for the owner at the same step is no news.
      if (waitsHere(run) && state.kind === "waiting")
        return {
          ...{ ...about, kind: "workflow-stopped" as const, url: pull?.url },
          detail: state.note,
          key: `${run.id} ${state.step}`,
        };
      const block = askingBlock(run)?.block;
      if (!block) return [];
      return {
        ...{ ...about, url: pull?.url, key: keyOf(block) },
        // No Chief of Staff asks something about a design that cannot work.
        ...(block.design
          ? {
              kind: "workflow-stopped" as const,
              detail: "note" in state ? state.note : undefined,
            }
          : { kind: "workflow-asks" as const }),
      };
    }),
    ...(data.designs ?? []).filter(asksOwner).map((design) => ({
      ...{ item: designItem(design.id), title: design.title, url: undefined },
      ...{ kind: "workflow-asks" as const, key: keyOf(design.blocks!.at(-1)!) },
    })),
  ];
  next.asking = asking.map(({ key }) => key);
  next.merged = merges.flatMap(({ run, done }) => (done ? run.id : []));
  // One reviewer speaks for the others of its workflow, first of all one that failed.
  const reviewers = new Map<string, { id: string; item: Found }>();
  const quiet = new Set(seen?.quiet);
  const closings = endedAgents(data.completions, data.assignments);
  for (const agent of data.agents) {
    // Stored even when it is cleared, so showing the agent again is not news. The same
    // for a conversation that is unlinked.
    const need = agentOutcome(agent);
    // Only the owner can take care of what its answer says, and nothing else tells it.
    const asks = agent.progress?.kind === "needs-you";
    // A question needs the owner, also in a workflow.
    const alone = need === "agent-waiting" || asks;
    const followed = alone
      ? undefined
      : (followedAs(agent, data.workflows?.runs, data.assignments) ??
        closings.get(agent.id));
    const together =
      alone || followed ? undefined : reviewedTogether(agent, data);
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
        : before !== need || (asks && quiet.has(agent.id));
    if (!seen || !need || !news) continue;
    quiet.add(agent.id);
    // The conversation of a task only needs the owner for a permission.
    const talks =
      agent.talk === undefined ? agent.chat : need !== "agent-waiting";
    if (followed || agent.cleared || talks) continue;
    if (speaksFor(agent, data.designs) || splitSpeaksFor(agent, data.splits))
      continue;
    const { id, title } = agent;
    const item: Found = { kind: need, item: "Agent:" + id, title };
    if (together) {
      if (need === "agent-failed" || !reviewers.has(together.run))
        reviewers.set(together.run, { id, item });
      continue;
    }
    found.push(item);
    quiet.delete(id);
  }
  for (const { id, item } of reviewers.values()) {
    found.push(item);
    quiet.delete(id);
  }
  next.quiet = [...quiet].filter((id) => next.agents[id]);
  // The tasks at work win over an open project.
  const pulls = new Map<string, { pr: PR; from: PullFrom }>();
  for (const [from, prs] of [
    ["open", open.prs],
    ["work", data.prs],
  ] as const)
    for (const pr of prs) pulls.set(prKey(pr), { pr, from });
  for (const [item, entry] of pulls) {
    const { pr } = entry;
    const from: PullFrom = news.reviewed?.added.has(pr.url)
      ? "review"
      : entry.from;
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
      from,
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
  // How the code of each project was read. One that failed or that is paused says nothing,
  // and does not speak for the others, also when they share a repository.
  const read = new Map<string, boolean>();
  for (const { repository, uses } of [
    ...(data.projects ?? []),
    ...open.projects,
  ]) {
    const code = uses?.find((s) => s.role === "code");
    const key = repository.toLowerCase();
    if (code)
      read.set(key, !!read.get(key) || (!code.problem && !code.pausedAt));
  }
  const isUnread = (url: string) =>
    !(read.get(repositoryOf(url) ?? "") ?? !pullsProblem(data.errors));
  const openRepositories = new Set(
    open.projects.map((p) => p.repository.toLowerCase()),
  );
  for (const [item, pr] of Object.entries(seen?.prs ?? {})) {
    if (next.prs[item]) continue;
    // Only one of a task at work, or of an open project, is asked about.
    const asked =
      pr.from === "work" ||
      (pr.from === "open" && openRepositories.has(repositoryOf(pr.url) ?? ""));
    // Before the first answer about the reviews, nothing says that one is gone.
    if (pr.from === "review" && news.reviewed && !news.reviewed.read)
      next.prs[item] = pr;
    if (!asked) continue;
    const state = isUnread(pr.url)
      ? undefined
      : await closedAs(pr.url).catch(() => undefined);
    // One of a project in doubt comes back with it, and is not new then.
    if (
      !state ||
      (state === "OPEN" && repositories.has(repositoryOf(pr.url) ?? "")) ||
      (state === "MERGED" && mergeOf(pr.url)?.done === false)
    )
      next.prs[item] = pr;
    else if (state !== "OPEN" && !(state === "MERGED" && mergeOf(pr.url)))
      found.push({
        kind: state === "MERGED" ? "pr-merged" : "pr-closed",
        item,
        title: pr.title,
        url: pr.url,
      });
  }
  // The first list of a source says nothing new, even when it is empty. Only the lists
  // of an open project are read, so the first one after it opens says nothing.
  const before = seen?.lists ?? [];
  const lists = Object.entries(open.taskLists);
  const listsOf = (taskId: string) =>
    lists.flatMap(([list, ids]) => (ids.includes(taskId) ? [list] : []));
  // A list of an open project stays known while its source fails. The others are
  // forgotten.
  const openLists = new Set(open.projects.map(listKey));
  next.lists = [
    ...new Set([
      ...before.filter((list) => openLists.has(list)),
      ...lists.map(([list]) => list),
    ]),
  ];
  const known = new Set(next.tasks);
  const added = open.tasks.filter(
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
  next.health = followHealths(seen, news, found);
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
    for (const { profile, requestId, taskId, prNumber } of started)
      found.push({
        kind: "plan-started",
        item: planItem(requestId),
        title:
          data.tasks.find((t) => t.id === taskId)?.title ??
          (taskId
            ? taskName(taskId)
            : prNumber
              ? "PR #" + prNumber
              : profileOf(profile).use),
      });
  }
  next.plans = {
    attention: needing.map((plan) => plan.id),
    started: [...plans.started, ...started.map((a) => a.requestId)].slice(
      -startLimit,
    ),
  };
  const designs = data.designs ?? [];
  const toldOf = new Set(seen?.designs);
  for (const design of designs) {
    const { id, opinion, state, title } = design;
    if (needsReview(design) && !asksOwner(design)) {
      if (seen && !toldOf.has(id))
        found.push({
          kind:
            "failed" in state && state.failed ? "agent-failed" : "design-ready",
          ...{ item: designItem(id), title },
        });
      toldOf.add(id);
    }
    // While its tool is silent, it may still wait as it did.
    else if (
      ![state, opinion?.state].some((s) => s && "unread" in s && s.unread)
    )
      toldOf.delete(id);
  }
  // One that is not shown now can come back with its project.
  next.designs = [...toldOf].slice(-startLimit);
  // One for a checkout, however many tasks and links it has.
  const lacking = (data.workflows?.runs ?? []).filter(lacksProject);
  const projectOf = ({ projectId }: (typeof lacking)[number]) =>
    [...(data.unavailable ?? []), ...(data.projects ?? [])].find(
      (p) => p.id === projectId,
    );
  // The project can be back a moment before its workflows know it.
  const unsolved = new Set(
    [...doubted, ...lacking.map(projectOf)].map((p) => p?.sourceId),
  );
  next.projects = (seen?.projects ?? []).filter((id) => unsolved.has(id));
  for (const run of lacking) {
    const project = projectOf(run);
    if (!project || next.projects.includes(project.sourceId)) continue;
    next.projects.push(project.sourceId);
    if (seen)
      found.push({
        kind: "project-missing",
        item: runItem(run.id),
        title: project.name,
      });
  }
  const roadmaps = data.roadmaps ?? [];
  const { proposed = [], attention = [] } = seen?.roadmaps ?? {};
  // One that is not shown now can come back with its project.
  const hidden = attention.filter(
    (key) => !roadmaps.some((r) => r.steps.some((s) => s.launchId === key)),
  );
  next.roadmaps = { proposed: [...proposed], attention: [...hidden] };
  for (const { id, name, projectId, state, steps } of roadmaps) {
    const named = (title: string) => (name ? `${title} · ${name}` : title);
    if (state.kind === "proposed" && !proposed.includes(id)) {
      next.roadmaps.proposed.push(id);
      if (seen)
        found.push({
          ...{ kind: "roadmap-proposed", item: roadmapItem(id) },
          title: named(
            data.projects?.find((p) => p.id === projectId)?.name ?? "",
          ),
        });
    }
    if (state.kind !== "running") continue;
    for (const { launchId, state, title } of steps) {
      if (!needsOwner(state)) continue;
      next.roadmaps.attention.push(launchId);
      // Its workflow already said it.
      const told = "told" in state && state.told;
      if (seen && !told && !attention.includes(launchId))
        found.push({
          ...{ kind: "roadmap-attention", item: roadmapItem(id) },
          title: named(title),
        });
    }
  }
  next.roadmaps.proposed = next.roadmaps.proposed.slice(-startLimit);
  next.roadmaps.attention = next.roadmaps.attention.slice(-startLimit);
  const splitNews = (data.splits ?? []).flatMap((split) =>
    splitNeeds(split)
      // Its workflow or its result already said it.
      .filter((need) => !need.told)
      .map(({ key }) => ({ split, key: `${split.id} ${key}` })),
  );
  next.splits = splitNews.map((n) => n.key);
  if (seen)
    for (const split of new Set(
      splitNews
        .filter((n) => !seen.splits?.includes(n.key))
        .map((n) => n.split),
    ))
      found.push({
        kind:
          split.state.kind === "proposed"
            ? "split-proposed"
            : "split-attention",
        ...{ item: splitItem(split.id), title: split.title },
      });
  // With its last event, because the same task can need the owner again.
  const results = (data.completions ?? []).flatMap((c) => {
    const { needsYou, reason } = describeCompletion(c);
    const last = c.events.at(-1);
    if (c.unread || !last) return [];
    const byDucky = last.kind === "completed" && last.by === "ducky";
    if (!byDucky && (!needsYou || last.kind === "stopped")) return [];
    return [
      {
        key: `${c.id}:${c.events.length}:${needsYou}`,
        ...{ item: resultItem(c.id), title: c.title },
        kind: byDucky ? ("task-completed" as const) : ("result-ready" as const),
        detail: byDucky ? lastJudged(c)?.reason : reason,
        url:
          last.kind === "completed" && last.comment
            ? last.comment
            : taskUrl(c.taskId),
      },
    ];
  });
  next.results = results.map((r) => r.key).slice(-startLimit);
  if (seen)
    for (const { key, ...news } of results)
      if (!seen.results?.includes(key)) found.push(news);
  const now = Date.now();
  next.quotas = Object.fromEntries(
    Object.entries(seen?.quotas ?? {}).filter(([, until]) => until > now),
  );
  for (const { account, since: _, ...item } of waitingForAccount(data)) {
    const key = accountKey(account);
    const until = account.until
      ? Date.parse(account.until) + resetMoves
      : now + withoutReset;
    const known = next.quotas[key];
    if (seen && !known) found.push({ kind: "quota-waiting", ...item });
    // It can go on for a longer window, and the owner knows it already.
    next.quotas[key] = Math.max(known ?? 0, until);
  }
  // Once for each tool, until nothing waits for it any more.
  const tools = new Map(
    waitingForTool(data)
      .map(({ detail, tool }) => ({
        ...{
          detail,
          title: tool.plugin ? `Plugin ${tool.plugin.name}` : toolName(tool),
        },
        item: toolItem(tool),
      }))
      .reverse()
      .map((news) => [news.item, news]),
  );
  next.tools = [...tools.keys()];
  if (seen)
    for (const news of tools.values())
      if (!seen.tools?.includes(news.item))
        found.push({ kind: "tool-missing", ...news });
  if (seen) {
    for (const run of ended.filter(needsLook))
      if (!told(run.id))
        found.push({
          kind:
            finalAnswer(run)?.kind === "asks"
              ? "workflow-asks"
              : run.state.kind === "ready"
                ? "workflow-ready"
                : "workflow-stopped",
          ...{ item: runItem(run.id), title: run.title, url: run.pull?.url },
        });
    for (const { key, ...news } of asking)
      if (!seen.asking?.includes(key)) found.push(news);
    for (const { detail, done, run } of merges)
      if (done && !seen.merged?.includes(run.id))
        found.push({
          ...{ kind: "workflow-merged", item: runItem(run.id) },
          ...{ title: run.title, url: run.pull?.url, detail },
        });
  }
  return { seen: next, found };
}
