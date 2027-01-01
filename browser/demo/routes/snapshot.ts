import { visibleActivity } from "../../../shared/attention.ts";
import { endedAgents } from "../../../shared/completions.ts";
import { fixesOf } from "../../../shared/conflicts.ts";
import {
  assignedTaskIds,
  prAgents,
  repositoryOf,
  taskIds,
} from "../../../shared/links.ts";
import { heldBy } from "../../../shared/held.ts";
import { forOverview, historyFor } from "../../../shared/history.ts";
import { historyOf } from "../../../shared/final.ts";
import { withProgress } from "../../../shared/progress.ts";
import { sameModels } from "../../../shared/same-model.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Side } from "../../../shared/schema/overlaps.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { type StepTimes } from "../../../shared/schema/step-times.ts";
import { olderProblem, reviewsSecurity } from "../../../shared/security.ts";
import { chainsOf, workingIn } from "../../../shared/step-times.ts";
import { taskRepository, withOwnLists } from "../../../shared/tasks.ts";
import { whyUnavailable } from "../../../shared/unavailable.ts";
import { followedAs } from "../../../shared/workflows-runs.ts";
import { merged, unreadable } from "../data/agents.ts";
import { answers } from "../data/answers.ts";
import { repository } from "../data/basics.ts";
import { earlier } from "../data/checks.ts";
import { overlaps } from "../data/overlaps.ts";
import { names } from "../data/pulls.ts";
import { usualTimes, waits } from "../data/times.ts";
import { findingsIn } from "../findings.ts";
import { servicesOf } from "../services.ts";
import { type Route } from "../route.ts";
import { read } from "../state.ts";
import { withChats } from "./chats.ts";
import { withTalks } from "./talks.ts";
import { clear } from "./cleared.ts";
import { headsOf } from "./compass.ts";
import { shownDesigns } from "./designs.ts";
import { marks } from "./finished.ts";
import { shownGarden } from "./garden.ts";
import { shownOwnBots } from "./own-bots.ts";
import { tasksOf, view, withOutage, withSubtasks } from "./projects.ts";
import { waitingLessons } from "./team-lessons.ts";

// What the server reads from Git and GitHub.
function labelled(data: Snapshot): Agent[] {
  const pulls = prAgents(data);
  const ended = endedAgents(data.completions, data.assignments);
  return clear(data).map((agent) => {
    const { id, unsent, updatedAt } = agent;
    const tasks = assignedTaskIds(agent, data).map((taskId) =>
      data.tasks.find((t) => t.id === taskId),
    );
    const answer = answers[id];
    const use = data.assignments!.find((a) => a.agentId === id)?.profile;
    return withProgress(agent, {
      marked: marks.get(id) === updatedAt,
      followed:
        followedAs(agent, data.workflows?.runs, data.assignments) ??
        ended.get(id),
      unpushed: unsent && {
        files: unsent.files,
        commits: 0,
        branch: unsent.branch,
      },
      // An agent that started in the demo wrote nothing.
      older:
        !!answer && reviewsSecurity(use) && olderProblem(answer)
          ? "found"
          : undefined,
      completed: tasks.length > 0 && tasks.every((t) => t?.completed),
      pull: merged.includes(id)
        ? "closed"
        : data.prs.find((p) => pulls.get(p.url)?.some((a) => a.id === id))
            ?.number,
      worktreeProblem: unreadable.includes(id)
        ? "Ducky could not read its worktree."
        : undefined,
    });
  });
}

// At each read, so that an agent that ended has no time any more.
function timesIn(data: Snapshot, agents: Agent[]): StepTimes {
  const runs = data.workflows?.runs ?? [];
  return {
    working: workingIn({
      ...{ agents, errors: data.errors },
      chains: chainsOf(data.assignments ?? []),
      runs,
      isEnded: () => false,
      askedOf: () => ({ asked: 0 }),
      usualFor: ({ profile, projectId }) => usualTimes[projectId]?.[profile],
    }),
    waits: waits.filter((w) =>
      runs.some((run) => run.id === w.runId && run.state.kind === "waiting"),
    ),
  };
}

// What the overview shows of the projects in Ducky.
export function overview(): Snapshot {
  const data = withTalks(withChats(withOutage(read())));
  const inDucky = (id: string) => data.sources!.some((s) => s.id === id);
  const shown = (name = repository) =>
    data.sources!.some((s) => s.repository === name);
  const agents = labelled(data).filter(
    ({ prRepository, taskId, workspace }) => {
      const project = data.projects!.find(
        (p) => workspace && [p.workspaceId, p.sourceId].includes(workspace.id),
      );
      const name = prRepository ?? taskRepository(taskId ?? "") ?? repository;
      return project
        ? inDucky(project.sourceId)
        : data.sources!.some((s) => s.repository === name);
    },
  );
  const prs = data.prs.filter((p) => shown(repositoryOf(p.url)));
  const projects = withOwnLists(
    data.projects!.filter((p) => inDucky(p.sourceId)),
  ).map((p) => ({ ...p, uses: servicesOf(p, data) }));
  const own = new Set(projects.flatMap(tasksOf).map((t) => t.id));
  const linked = new Set([
    ...agents.flatMap((a) => taskIds(a, data)),
    ...prs.flatMap((p) => p.taskIds ?? p.taskId ?? []),
  ]);
  // One that was merged or closed has nothing to compare any more.
  const inProgress = ({ item }: Side) =>
    prs.some((p) => p.url === item) || agents.some((a) => a.id === item);
  const designs = shownDesigns(data);
  // Other people's issues are only in their project.
  const tasks = withSubtasks(
    data.tasks.filter(
      (t) =>
        !(t.author || t.completed) &&
        shown(taskRepository(t.id)) &&
        (own.has(t.id) || linked.has(t.id)),
    ),
    data.tasks,
  ).map((t) => ({ ...t, linkedOnly: !own.has(t.id) || undefined }));
  return {
    ...data,
    csrf: "demo",
    designs,
    held: projects.map((p) =>
      heldBy(p.id, view(p), {
        ...{ completions: data.completions, designs, prs, tasks },
        ...{ outside: data.outside, workflows: data.workflows },
        taskEnds: data.taskEnds,
      }),
    ),
    workflows: {
      ...data.workflows!,
      history: historyOf(
        [...data.workflows!.runs, ...earlier],
        data.projects ?? [],
      ),
    },
    agents,
    findings: findingsIn(data),
    garden: shownGarden(projects),
    ownBots: shownOwnBots(projects),
    refusals: data.refusals?.filter(
      (r) => r.count > r.seen && projects.some((p) => p.id === r.projectId),
    ),
    fixes: fixesOf(data.prs, data),
    health: data.health?.filter((h) =>
      projects.some((p) => p.repository === h.repository),
    ),
    compass: headsOf(projects),
    lessons: {
      list: data.lessons!.list.filter(
        ({ projectId, state }, i, all) =>
          state.kind !== "closed" &&
          projects.some((p) => p.id === projectId) &&
          all.findIndex((l) => l.projectId === projectId) === i,
      ),
      followed: data.lessons!.followed?.filter((f) =>
        projects.some((p) => p.id === f.projectId),
      ),
      team: waitingLessons(data),
      weekly: data.lessons!.weekly.filter((id) =>
        projects.some((p) => p.id === id),
      ),
    },
    // The demo knows no agent that used another model than the chosen one.
    sameModel: sameModels(
      data.bots ?? [],
      data.workflows?.saved ?? [],
      ({ model }) => model,
    ),
    overlaps: {
      list: overlaps.filter(({ sides }) => sides.every(inProgress)),
      leftOut: {},
    },
    prs,
    names: names.filter((n) => prs.some((p) => p.branch === n.local)),
    tasks,
    activity: visibleActivity(data.activity ?? [], agents),
    times: timesIn(data, agents),
    projects,
    unavailable: data.projects
      ?.filter((p) => !inDucky(p.sourceId))
      .map(({ id, name, repository, sourceId }) => ({
        ...{ id, name, repository, sourceId },
        reason: "removed" as const,
        detail: Object.values(whyUnavailable("removed")).join(" "),
      })),
  };
}

export const snapshot: Route[] = [
  {
    method: "GET",
    path: "/api/snapshot",
    answer() {
      const shown = forOverview(overview());
      // As the version of `/api/known`, so that the page asks again after a change.
      const known = [
        ...(shown.projects ?? []),
        ...(shown.sources ?? []),
        ...(shown.starred ?? []).map((id) => ({ id })),
      ]
        .map(({ id }) => id)
        .join(" ");
      return { ...shown, known };
    },
  },
  {
    method: "GET",
    path: "/api/history",
    answer({ query }) {
      const whole = overview();
      const found = historyFor(query.get("of") ?? "", {
        runs: whole.workflows?.runs ?? [],
        designs: whole.designs ?? [],
        assignments: whole.assignments ?? [],
        projects: whole.projects ?? [],
      });
      // The demo has answers of earlier runs, which only its overview counts.
      const own = whole.projects?.find((p) => p.id === query.get("of"));
      return {
        ...found,
        ...(own && {
          answers: whole.workflows?.history?.find(
            (h) => h.sourceId === own.sourceId,
          ),
        }),
      };
    },
  },
];
