// What happened in each project, for the bots with a job of the owner. The only writer of
// these events. It compares what Ducky sees now with what it saw last, so a restart repeats
// nothing. It reads no list: a full one comes from the page of an open project, and the tasks
// at work only say how what they hold changed. What the scripts of the owner said is saved
// already, so a cursor is enough for it, in every project.
import { codeOf, tasksIn } from "../services/index.ts";
import { isLaunchBranch } from "../shared/launch.ts";
import { isPullOf, prAgents, pullAt, pullTaskIds } from "../shared/links.ts";
import { isOver } from "../shared/roadmaps.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { orchestratorId } from "../shared/schema/tools.ts";
import { hasUse } from "../shared/schema/kinds.ts";
import { type Health } from "../shared/schema/health.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Task, taskId } from "../shared/schema/tasks.ts";
import {
  eventTextLimit,
  type EventKind,
  type ProjectEvent,
} from "../shared/schema/own-bots.ts";
import { concerns } from "../shared/services.ts";
import { inProject, listKey, taskName } from "../shared/tasks.ts";
import { noNews, type OpenNews } from "./open-news.ts";
import { type Services } from "./services.ts";
import { NotThere, Withheld } from "./sources/roles.ts";
import { type Stores } from "./storage/index.ts";
import { dayOf, type Change, type EventState } from "./storage/own-bots.ts";

type ReadState = Services["readPRState"];

type Known = {
  services: Pick<Services, "readPRState" | "readTaskDetail">;
  stores: Pick<
    Stores,
    "events" | "local" | "ownBots" | "projects" | "roadmaps" | "workflows"
  > &
    Pick<Stores, "written">;
};

const sources = [
  ...(["tasks", "pulls", "agents"] as const),
  ...(["reports", "main", "plans"] as const),
];

type Source = (typeof sources)[number];

// How many tasks and pull requests that left their list one check asks about.
const mostReads = 10;

// An older report can come back after a restore, and says nothing new.
const reportsCount = 30 * 86_400_000;

const cut = (value: string) =>
  value.length > eventTextLimit
    ? value.slice(0, eventTextLimit - 1) + "…"
    : value;

const isTask = (id?: string): id is string =>
  id !== undefined && taskId.safeParse(id).success;

// What was read in full of one project, while its page is open.
type Lists = { tasks?: Task[]; pulls?: PR[]; health?: Health };

// What the check already asked about a pull request, without asking again.
type Heard = (url: string) => ReturnType<ReadState> | undefined;

// A subject that only the tasks at work showed. Its list did not have it yet, so the first
// full list can still call it new.
const isMet = (state?: string) => !!state?.startsWith("met");

function listsOf(project: LinkedProject, open: OpenNews): Lists {
  const listed = open.taskLists[listKey(project)];
  const own = new Set(listed);
  const repository = project.repository.toLowerCase();
  return {
    tasks: listed && open.tasks.filter((t) => own.has(t.id)),
    pulls: open.pulls[project.id],
    health: open.health.find((h) => h.repository.toLowerCase() === repository),
  };
}

// Something that left its list, and the question about it.
type Missing = { key: string; read: () => Promise<void> };

type Told = Omit<ProjectEvent, "causes" | "detail" | "kind" | "title"> & {
  title: string;
  detail?: string;
};

// The own bots that led to something: those that led to the start whose work it is, and its
// bot. Empty when no own bot did it.
export function createCauses(stores: Known["stores"]) {
  const { ownBots, projects, workflows } = stores;
  const byLaunch = (requestId?: string): string[] => {
    if (!requestId) return [];
    const first = projects.assignment(requestId)?.workflow ?? requestId;
    return ownBots.starts.get(first)?.causes ?? [];
  };
  const byPull = (url: string, branch?: string): string[] => {
    const address = url.toLowerCase();
    const run = workflows
      .runs()
      .find((r) => r.pull?.url.toLowerCase() === address);
    if (run) return byLaunch(run.id);
    // Without a workflow, only the branch says whose pull request it is.
    const own =
      branch &&
      projects
        .allAssignments()
        .find(({ requestId }) => isLaunchBranch(requestId, branch));
    return own ? byLaunch(own.requestId) : [];
  };
  return {
    byLaunch,
    byPull,
    byTask(id: string): string[] {
      // The work that Ducky wrote for a start is a task before any run exists, and the one of
      // a reader never has a run.
      const start = ownBots.starts.ofTask(id);
      if (start) return start.causes;
      const last = workflows
        .runs()
        .filter((r) => r.taskId === id)
        .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
        .at(0);
      return byLaunch(last?.id);
    },
  };
}

export function createOwnEvents({ services, stores }: Known) {
  const { events, local, ownBots, projects, roadmaps, workflows, written } =
    stores;
  const causes = createCauses(stores);
  // When Ducky last asked about something that left its list, so that one that never answers
  // does not keep the others waiting.
  const askedAt = new Map<string, number>();
  // What the lists last said of a pull request, for the event of its end.
  const told = new Map<string, Told>();
  let cleaned = "";

  // The own bots whose work can have repaired the default branch. Nothing says which merge did
  // it, so each one since it broke counts.
  function repairedBy(projectId: string): string[] {
    const broken = ownBots.lastOf(projectId, "main");
    if (!broken) return [];
    const merged = ownBots
      .eventsAfter(projectId, { after: broken.id, most: 1000, since: 0 })
      .filter((e) => e.kind === "pull-merged");
    const works = ownBots.starts
      .of(projectId)
      .filter((start) => start.request?.profile === "own-writer")
      .filter(({ events, state, taskId }) => {
        const doneAt = taskId && written.get(taskId)?.doneAt;
        return doneAt
          ? Date.parse(doneAt) >= Date.parse(broken.at)
          : state.kind === "working" && events.includes(broken.id);
      });
    return [...new Set([...merged, ...works].flatMap((one) => one.causes))];
  }

  // The recent reports with the work that each one is about.
  function recentReports(data: Snapshot, now: number) {
    const runs = new Map(workflows.runs().map((r) => [r.id, r]));
    const launches = new Map(
      (data.assignments ?? []).map((a) => [a.requestId, a]),
    );
    return [...local.reportHeads(new Date(now - reportsCount).toISOString())]
      .map(([runId, heads]) => {
        const run = runs.get(runId);
        const launch =
          launches.get(runId) ?? (run ? undefined : projects.assignment(runId));
        return { runId, heads, run, launch };
      })
      .map((one) => ({
        ...one,
        projectId: one.run?.projectId ?? one.launch?.projectId,
      }));
  }

  type Reports = ReturnType<typeof recentReports>;

  // Compares one project with what Ducky saw last. `missing` are the reads that it still needs.
  function compare(
    project: LinkedProject,
    data: Snapshot,
    now: number,
    reports: Reports,
    lists: Lists,
    readState: ReadState,
    heard: Heard,
  ) {
    const before = ownBots.states(project.id);
    const changes: Change[] = [];
    const seen: string[] = [];
    const today = dayOf(now);
    const isFirst = (source: Source) => !before.has("first:" + source);

    // `event` is only for a source that Ducky looked at before, or for a change of one
    // subject that it saw itself.
    const see = (
      source: Source,
      subject: string,
      state: string,
      event?: (
        known: EventState | undefined,
      ) => (Told & { kind: EventKind; causes: () => string[] }) | undefined,
      isSure = !isFirst(source),
    ) => {
      const known = before.get(subject);
      if (known?.state === state) {
        if (known.day !== today) seen.push(subject);
        return;
      }
      const found = isSure
        ? event?.(isMet(known?.state) ? undefined : known)
        : undefined;
      changes.push({
        ...{ subject, state },
        event: found && {
          ...found,
          title: cut(found.title),
          detail: found.detail && cut(found.detail),
          causes: found.causes(),
        },
      });
    };
    const looked = (source: Source) => {
      if (isFirst(source))
        changes.push({ subject: "first:" + source, state: "seen" });
      else if (before.get("first:" + source)!.day !== today)
        seen.push("first:" + source);
    };

    // Those that a list had and has no more, the ones that waited the longest first.
    const left = (prefix: string, listed: Set<string>, open: string[]) =>
      [...before.values()].filter(
        ({ state, subject }) =>
          subject.startsWith(prefix) &&
          open.includes(state) &&
          !listed.has(subject),
      );
    const missing: Missing[] = [];
    const isBroken = (place: string) => !!data.errors[place];

    // `isFull` for one of the full list, else for one at work.
    function noteTask(task: Task, isFull: boolean) {
      const { completed, id, relations, title } = task;
      const subject = "task:" + id;
      const blocker = relations?.blockedBy.tasks.find((t) => !t.completed);
      const last = before.get(subject)?.state;
      const event = (kind: EventKind, detail?: string) => ({
        ...{ kind, task: id, title, detail },
        causes: () => causes.byTask(id),
      });
      const blocked = () =>
        event("task-blocked", `“${blocker!.title}” blocks it.`);
      // Ducky could not read what blocks it.
      const isUnsure = !relations && !!last?.endsWith("blocked");
      const sure = isFull ? undefined : true;
      if (completed)
        see(
          ...(["tasks", subject, "closed"] as const),
          (known) =>
            known || (!isFull && last) ? event("task-closed") : undefined,
          sure,
        );
      else if (isUnsure) return;
      else if (!isFull) {
        const unseen = !last || isMet(last);
        if (!blocker)
          see("tasks", subject, unseen ? "met" : "open", undefined, true);
        // Nothing says that it was not blocked before.
        else if (!last || last === "met:blocked")
          see("tasks", subject, "met:blocked", undefined, true);
        else see("tasks", subject, "blocked", blocked, true);
      }
      // A new one is only new at first, and the next check says that it is blocked.
      else if (blocker && ((last && !isMet(last)) || isFirst("tasks")))
        see("tasks", subject, "blocked", blocked);
      else
        see("tasks", subject, "open", (known) =>
          known ? undefined : event("task-new"),
        );
    }

    if (!isBroken(tasksIn(project.tasks).errors)) {
      const listed = new Set<string>();
      // The full list wins over the tasks at work.
      for (const [tasks, isFull] of [
        [lists.tasks ?? [], true],
        [data.tasks, false],
      ] as const)
        for (const task of tasks) {
          const subject = "task:" + task.id;
          if (listed.has(subject)) continue;
          if (!isTask(task.id) || !inProject(task, project)) continue;
          listed.add(subject);
          noteTask(task, isFull);
        }
      if (lists.tasks) {
        for (const { subject } of left("task:", listed, ["open", "blocked"])) {
          const id = subject.slice("task:".length);
          missing.push({
            key: project.id + " " + subject,
            async read() {
              const found = await services
                .readTaskDetail(id, project.repository, project.tasks)
                .catch((error: unknown) => {
                  if (error instanceof NotThere || error instanceof Withheld)
                    return undefined;
                  throw error;
                });
              see("tasks", subject, found?.completed ? "closed" : "gone", () =>
                found?.completed
                  ? {
                      ...{ kind: "task-closed", task: id },
                      title: found.title || taskName(id),
                      causes: () => causes.byTask(id),
                    }
                  : undefined,
              );
            },
          });
        }
        looked("tasks");
      }
    }

    // `isFull` for one of the full list, else for one at work.
    function notePull(pr: PR, task: string | undefined, isFull: boolean) {
      const subject = "pull:" + pr.number;
      const about: Told = { pull: pr.number, title: pr.title, task };
      const own = () => causes.byPull(pr.url, pr.branch);
      told.set(pr.url.toLowerCase(), about);
      const last = before.get(subject)?.state;
      const opened = (known: EventState | undefined) =>
        known
          ? undefined
          : { ...about, kind: "pull-opened" as const, causes: own };
      // One that the full list would have, and did not have at its last read, is new.
      const isNew =
        !last &&
        !isFirst("pulls") &&
        (pr.mine !== false || !!pr.reviewRequestedFromMe);
      if (isFull) see("pulls", subject, "open", opened);
      else if (isNew) see("pulls", subject, "open", opened, true);
      else
        see(
          ...(["pulls", subject] as const),
          !last || isMet(last) ? "met" : "open",
          undefined,
          true,
        );
      if (pr.ci !== "failed" && pr.ci !== "passed") return;
      const { ci } = pr;
      const checks = before.get("ci:" + pr.number)?.state;
      // Not every list names the commit.
      if (!pr.headRefOid && checks?.startsWith(ci)) return;
      // A new commit that fails again is new.
      const result = pr.headRefOid ? `${ci} ${pr.headRefOid}` : ci;
      see(
        ...(["pulls", "ci:" + pr.number, result] as const),
        (known) =>
          ci === "failed"
            ? {
                ...{ ...about, kind: "ci-failed", causes: own },
                detail: failedChecks(pr),
              }
            : known?.state.startsWith("failed")
              ? { ...about, kind: "ci-passed", causes: own }
              : undefined,
        isFull ? undefined : !!last || isNew,
      );
    }

    // How one that left ended.
    function noteEnd(
      subject: string,
      pull: number,
      state: Awaited<ReturnType<ReadState>>,
      isSure?: boolean,
    ) {
      const url = pullAt(project.repository, pull);
      const kind =
        state === "MERGED"
          ? "pull-merged"
          : state === "CLOSED"
            ? "pull-closed"
            : undefined;
      see(
        ...(["pulls", subject] as const),
        kind ? state.toLowerCase() : "gone",
        () => {
          if (!kind) return;
          const run = workflows
            .runs()
            .find((r) => r.pull?.url.toLowerCase() === url.toLowerCase());
          const last =
            told.get(url.toLowerCase()) ?? ownBots.lastOf(project.id, subject);
          return {
            ...{ kind, pull },
            task: last?.task ?? run?.taskId,
            title: last?.title ?? run?.title ?? `Pull request #${pull}`,
            causes: () => {
              const found = causes.byPull(url);
              return found.length
                ? found
                : (ownBots.lastOf(project.id, subject)?.causes ?? []);
            },
          };
        },
        isSure,
      );
    }

    // Those that ended, as far as the check already knows.
    const ends: Promise<void>[] = [];
    if (!isBroken(codeOf(project.repository).errors)) {
      const listed = new Set<string>();
      const full = lists.pulls ?? [];
      const all = {
        ...data,
        prs: [...full, ...data.prs],
        tasks: [...(lists.tasks ?? []), ...data.tasks],
      };
      const onPull = prAgents(all);
      for (const [prs, isFull] of [
        [full, true],
        [data.prs, false],
      ] as const)
        for (const pr of prs) {
          const subject = "pull:" + pr.number;
          if (listed.has(subject)) continue;
          const tasks = pullTaskIds(pr, onPull.get(pr.url) ?? [], all);
          if (!isPullOf(project, pr, tasks, all)) continue;
          listed.add(subject);
          notePull(pr, tasks.find(isTask), isFull);
        }
      for (const { subject } of left("pull:", listed, ["open"])) {
        const pull = Number(subject.slice("pull:".length));
        const url = pullAt(project.repository, pull);
        if (lists.pulls)
          missing.push({
            key: project.id + " " + subject,
            read: async () => noteEnd(subject, pull, await readState(url)),
          });
        // Absent from the tasks at work says nothing alone.
        else {
          const end = heard(url)?.then(
            (state) => {
              if (state !== "OPEN") noteEnd(subject, pull, state, true);
            },
            () => {},
          );
          if (end) ends.push(end);
        }
      }
      if (lists.pulls) looked("pulls");
    }

    // Other places have a key too, also without an error.
    const isAway = Object.entries(data.errors).some(([place, problem]) => {
      const tool = orchestratorId.safeParse(place).data;
      return !!problem && !!tool && concerns(project, tool);
    });
    if (!isAway) {
      const launches = new Map(
        (data.assignments ?? []).map((a) => [a.requestId, a]),
      );
      for (const agent of data.agents) {
        const launch = agent.launchId && launches.get(agent.launchId);
        if (launch && launch.projectId === project.id) noteAgent(agent, launch);
      }
      looked("agents");
    }

    function noteAgent(agent: Agent, launch: Assignment) {
      // Otherwise each question to the Chief of Staff would cause the next one.
      if (agent.chat || agent.talk || hasUse("chief", launch.profile)) return;
      const subject = "agent:" + launch.requestId;
      const { status, title } = agent;
      const last = before.get(subject)?.state;
      // An agent that the owner read at once is only at rest. One that Ducky never saw at work
      // did not begin yet.
      if (status === "idle" && !last && !isFirst("agents")) return;
      const state = status === "idle" ? "done" : status;
      const task = agent.taskId ?? launch.taskId;
      const about = {
        ...{ title, launch: launch.requestId },
        detail: profileOf(launch.profile).use,
        task: isTask(task) ? task : undefined,
        pull: agent.prNumber ?? launch.prNumber,
        causes: () => causes.byLaunch(launch.requestId),
      };
      const kinds: Partial<Record<string, EventKind>> = {
        ...{ done: "agent-finished", failed: "agent-failed" },
        waiting: "agent-asks",
      };
      const kind = kinds[state];
      see("agents", subject, state, () => kind && { ...about, kind });
    }

    for (const { heads, launch, projectId, run, runId } of reports) {
      if (projectId !== project.id) continue;
      for (const head of heads) {
        const task = run?.taskId ?? launch?.taskId;
        const about = {
          title: run?.title ?? (task ? taskName(task) : "Work of an agent"),
          ...{ task, pull: run?.pull?.number, launch: runId },
          causes: () => causes.byLaunch(runId),
        };
        see(
          "reports",
          "report:" + head.id,
          head.findings ? "findings" : "none",
          () =>
            head.findings
              ? {
                  ...{ ...about, kind: "review-findings" },
                  detail:
                    head.findings === 1
                      ? "1 finding"
                      : `${head.findings} findings`,
                }
              : undefined,
        );
        const checks = `checks:${runId}:${head.id}`;
        const last = before.get(checks)?.state;
        // Its texts can go later, so the first look counts.
        const failed =
          !last && !isFirst("reports")
            ? failedCheck(local.reports(runId).find((r) => r.id === head.id))
            : undefined;
        see("reports", checks, last ?? (failed ? "failed" : "seen"), () =>
          failed
            ? { ...about, kind: "check-failed", detail: failed }
            : undefined,
        );
      }
    }
    looked("reports");

    const { health } = lists;
    if (health && !health.late && !isBroken("health")) {
      const { state } = health;
      if (state.kind === "broken") {
        const { checks, since } = state;
        see("main", "main", "broken", () => ({
          ...{ kind: "main-broken", title: since.title, pull: since.number },
          detail: "Failed: " + checks.map((c) => c.name).join(", "),
          causes: () =>
            since.number
              ? causes.byPull(pullAt(project.repository, since.number))
              : [],
        }));
      } else if (state.kind === "passed")
        see("main", "main", "passed", (last) =>
          last?.state === "broken"
            ? {
                ...{ kind: "main-repaired", title: health.branch },
                causes: () => repairedBy(project.id),
              }
            : undefined,
        );
      looked("main");
    }

    for (const { id, projectId, state, steps } of roadmaps.list()) {
      if (projectId !== project.id) continue;
      if (state.kind === "proposed" || state.kind === "refused") continue;
      const over = steps.length > 0 && steps.every((s) => isOver(s.state));
      see("plans", "plan:" + id, over ? "over" : "open", () =>
        over
          ? {
              ...{ kind: "plan-over", title: steps.at(-1)!.title },
              detail: `A plan of ${steps.length} steps`,
              causes: () => [],
            }
          : undefined,
      );
    }
    looked("plans");

    return {
      ...{ ends, missing },
      save: () => ownBots.note(project.id, changes, seen, now),
    };
  }

  // The state is the last event that Ducky noted, and is saved with what it noted. Its text
  // is from a stranger, and nothing says which bot could have sent it. Ducky forgets this state
  // after 60 days without an event, when none of those that it noted is left.
  function noteScripts(projectId: string, now: number) {
    const cursor = Number(ownBots.states(projectId).get("scripts")?.state ?? 0);
    const changes: Change[] = events
      .after(projectId, cursor, now)
      .map(({ at, id, text, type }) => ({
        ...{ subject: "scripts", state: String(id), at },
        event: {
          ...{ kind: "script", script: type, title: type, causes: [] },
          detail: cut(text.trim()) || undefined,
        },
      }));
    ownBots.note(projectId, changes, [], now);
  }

  return {
    // `data` is about the tasks at work. `readState` can have answers that this check
    // already got, and `heard` gives only those.
    async noteEvents(
      data: Snapshot,
      {
        open = noNews(),
        readState = services.readPRState,
        heard = () => undefined,
      }: { open?: OpenNews; readState?: ReadState; heard?: Heard } = {},
    ) {
      const now = Date.now();
      const today = dayOf(now);
      if (cleaned !== today) {
        ownBots.clean(now);
        cleaned = today;
      }
      const reports = recentReports(data, now);
      const known = new Map(
        [...open.projects, ...(data.projects ?? [])].map((p) => [p.id, p]),
      );
      const compared = [...known.values()]
        .filter((project) => !project.outage)
        .map((project) =>
          compare(
            ...([project, data, now, reports] as const),
            ...([listsOf(project, open), readState, heard] as const),
          ),
        );
      await Promise.all(compared.flatMap((c) => c.ends));
      const missing = compared
        .flatMap((c) => c.missing)
        .sort((a, b) => (askedAt.get(a.key) ?? 0) - (askedAt.get(b.key) ?? 0))
        .slice(0, mostReads);
      await Promise.all(
        missing.map(async ({ key, read }) => {
          askedAt.set(key, now);
          // Without an answer, nothing changed.
          await read().then(
            () => askedAt.delete(key),
            () => {},
          );
        }),
      );
      for (const { save } of compared) save();
      // Nothing is read for these, so a project that is not open has them too.
      for (const id of new Set([
        ...known.keys(),
        ...projects.list().map((p) => p.id),
      ]))
        noteScripts(id, now);
    },
  };
}

const failedChecks = ({ checks = [] }: PR) => {
  const failed = checks.filter((c) => c.status === "failed");
  return failed.length
    ? "Failed: " + failed.map((c) => c.name).join(", ")
    : undefined;
};

type Report = ReturnType<Stores["local"]["reports"]>[number];

// What a check found, in the words of its own report. Undefined when nothing failed.
function failedCheck(report?: Report) {
  const criterion = report?.criteria?.find((c) => c.state === "not met");
  if (criterion) return criterion.about;
  const bug = report?.bugs?.find((b) => !b.caughtBy);
  return bug && `No test fails with this bug: ${bug.about}`;
}
