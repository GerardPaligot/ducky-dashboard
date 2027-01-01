// What happened in each project, for the bots with a job of the owner. The only writer of
// these events. It compares what Ducky sees now with what it saw last, so a restart repeats
// nothing. What the scripts of the owner said is saved already, so a cursor is enough for it.
import { codeOf, tasksIn } from "../services/index.ts";
import { isLaunchBranch } from "../shared/launch.ts";
import { isPullOf, prAgents, pullAt, pullTaskIds } from "../shared/links.ts";
import { isOver } from "../shared/roadmaps.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { orchestratorId } from "../shared/schema/tools.ts";
import { hasUse } from "../shared/schema/kinds.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { profileOf } from "../shared/schema/profiles.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { taskId } from "../shared/schema/tasks.ts";
import {
  eventTextLimit,
  type EventKind,
  type ProjectEvent,
} from "../shared/schema/own-bots.ts";
import { concerns } from "../shared/services.ts";
import { inProject, taskName } from "../shared/tasks.ts";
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
    readState: ReadState,
  ) {
    const before = ownBots.states(project.id);
    const changes: Change[] = [];
    const seen: string[] = [];
    const today = dayOf(now);
    const isFirst = (source: Source) => !before.has("first:" + source);

    // `event` is only for a source that Ducky looked at before.
    const see = (
      source: Source,
      subject: string,
      state: string,
      event?: (
        known: EventState | undefined,
      ) => (Told & { kind: EventKind; causes: () => string[] }) | undefined,
    ) => {
      const known = before.get(subject);
      if (known?.state === state) {
        if (known.day !== today) seen.push(subject);
        return;
      }
      const found = isFirst(source) ? undefined : event?.(known);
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

    if (!isBroken(tasksIn(project.tasks).errors)) {
      const listed = new Set<string>();
      for (const task of data.tasks) {
        if (!isTask(task.id) || !inProject(task, project)) continue;
        const { completed, id, relations, title } = task;
        const subject = "task:" + id;
        listed.add(subject);
        const blocker = relations?.blockedBy.tasks.find((t) => !t.completed);
        const known = before.get(subject)?.state;
        const event = (kind: EventKind, detail?: string) => ({
          ...{ kind, task: id, title, detail },
          causes: () => causes.byTask(id),
        });
        if (completed)
          see("tasks", subject, "closed", (last) =>
            last ? event("task-closed") : undefined,
          );
        // Ducky could not read what blocks it.
        else if (!relations && known === "blocked") continue;
        // A new one is only new at first, and the next check says that it is blocked.
        else if (blocker && (known || isFirst("tasks")))
          see("tasks", subject, "blocked", () =>
            event("task-blocked", `“${blocker.title}” blocks it.`),
          );
        else
          see("tasks", subject, "open", (last) =>
            last ? undefined : event("task-new"),
          );
      }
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

    if (!isBroken(codeOf(project.repository).errors)) {
      const listed = new Set<string>();
      const onPull = prAgents(data);
      for (const pr of data.prs) {
        const tasks = pullTaskIds(pr, onPull.get(pr.url) ?? [], data);
        if (!isPullOf(project, pr, tasks, data)) continue;
        const subject = "pull:" + pr.number;
        listed.add(subject);
        const about: Told = {
          ...{ pull: pr.number, title: pr.title },
          task: tasks.find(isTask),
        };
        const own = () => causes.byPull(pr.url, pr.branch);
        told.set(pr.url.toLowerCase(), about);
        see("pulls", subject, "open", (last) =>
          last ? undefined : { ...about, kind: "pull-opened", causes: own },
        );
        if (pr.ci !== "failed" && pr.ci !== "passed") continue;
        const { ci } = pr;
        // A new commit that fails again is new.
        const result = pr.headRefOid ? `${ci} ${pr.headRefOid}` : ci;
        see("pulls", "ci:" + pr.number, result, (last) =>
          ci === "failed"
            ? {
                ...{ ...about, kind: "ci-failed", causes: own },
                detail: failedChecks(pr),
              }
            : last?.state.startsWith("failed")
              ? { ...about, kind: "ci-passed", causes: own }
              : undefined,
        );
      }
      for (const { subject } of left("pull:", listed, ["open"])) {
        const pull = Number(subject.slice("pull:".length));
        const url = pullAt(project.repository, pull);
        missing.push({
          key: project.id + " " + subject,
          async read() {
            const state = await readState(url);
            const kind =
              state === "MERGED"
                ? "pull-merged"
                : state === "CLOSED"
                  ? "pull-closed"
                  : undefined;
            see("pulls", subject, kind ? state.toLowerCase() : "gone", () => {
              if (!kind) return;
              const run = workflows
                .runs()
                .find((r) => r.pull?.url.toLowerCase() === url.toLowerCase());
              const last =
                told.get(url.toLowerCase()) ??
                ownBots.lastOf(project.id, subject);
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
            });
          },
        });
      }
      looked("pulls");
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

    const health = data.health?.find(
      (h) => h.repository.toLowerCase() === project.repository.toLowerCase(),
    );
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

    // The state is the last event that Ducky noted, and is saved with what it noted. Its text
    // is from a stranger, and nothing says which bot could have sent it. Ducky forgets this state
    // after 60 days without an event, when none of those that it noted is left.
    const cursor = Number(before.get("scripts")?.state ?? 0);
    for (const { at, id, text, type } of events.after(project.id, cursor, now))
      changes.push({
        ...{ subject: "scripts", state: String(id), at },
        event: {
          ...{ kind: "script", script: type, title: type, causes: [] },
          detail: cut(text.trim()) || undefined,
        },
      });

    return {
      missing,
      save: () => ownBots.note(project.id, changes, seen, now),
    };
  }

  return {
    // `readState` can have answers that this check already got.
    async noteEvents(
      data: Snapshot,
      readState: ReadState = services.readPRState,
    ) {
      const now = Date.now();
      const today = dayOf(now);
      if (cleaned !== today) {
        ownBots.clean(now);
        cleaned = today;
      }
      const reports = recentReports(data, now);
      const compared = (data.projects ?? [])
        .filter((project) => !project.outage)
        .map((project) => compare(project, data, now, reports, readState));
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
