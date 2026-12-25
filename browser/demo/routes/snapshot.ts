import { visibleActivity } from "../../../shared/attention.ts";
import { fixesOf } from "../../../shared/conflicts.ts";
import {
  assignedTaskIds,
  prAgents,
  repositoryOf,
  taskIds,
} from "../../../shared/links.ts";
import { withProgress } from "../../../shared/progress.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { issueRepository } from "../../../shared/tasks.ts";
import { followedAs } from "../../../shared/workflows.ts";
import { merged, unreadable } from "../data/agents.ts";
import { notes } from "../data/basics.ts";
import { findingsIn } from "../findings.ts";
import { type Route } from "../route.ts";
import { read } from "../state.ts";
import { clear } from "./cleared.ts";
import { marks } from "./finished.ts";
import { tasksOf, withOutage } from "./projects.ts";

// What the server reads from Git and GitHub.
function labelled(data: Snapshot): Agent[] {
  const pulls = prAgents(data);
  return clear(data).map((agent) => {
    const { id, unsent, updatedAt } = agent;
    const tasks = assignedTaskIds(agent, data).map((taskId) =>
      data.tasks.find((t) => t.id === taskId),
    );
    return withProgress(agent, {
      marked: marks.get(id) === updatedAt,
      followed: followedAs(agent, data.workflows?.runs, data.assignments),
      unpushed: unsent && {
        files: unsent.files,
        commits: 0,
        branch: unsent.branch,
      },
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

// What the overview shows of the projects that are selected.
function overview(): Snapshot {
  const data = withOutage(read());
  const enabled = data.sources!.filter((p) => p.enabled);
  const agents = enabled.some((p) => p.id === "mobile") ? labelled(data) : [];
  const shown = (repository?: string) =>
    repository !== notes || enabled.some((p) => p.repository === notes);
  const prs = data.prs.filter((p) => shown(repositoryOf(p.url)));
  const projects = data.projects!.filter((p) =>
    enabled.some((e) => e.id === p.sourceId),
  );
  const own = new Set(projects.flatMap(tasksOf).map((t) => t.id));
  const linked = new Set([
    ...agents.flatMap((a) => taskIds(a, data)),
    ...prs.flatMap((p) => p.taskIds ?? p.taskId ?? []),
  ]);
  return {
    ...data,
    csrf: "demo",
    agents,
    findings: findingsIn(data),
    fixes: fixesOf(data.prs, data),
    prs,
    // Other people's issues are only in their project.
    tasks: data.tasks
      .filter(
        (t) =>
          !(t.author || t.completed) &&
          shown(issueRepository(t.id)) &&
          (own.has(t.id) || linked.has(t.id)),
      )
      .map((t) => ({
        ...t,
        linkedOnly: !own.has(t.id) || undefined,
        openSubtasks: data.tasks.filter(
          (s) => s.parentId === t.id && !s.completed,
        ).length,
      })),
    activity: visibleActivity(data.activity ?? [], agents),
    projects,
    unavailable: data.projects
      ?.filter((p) => !enabled.some((e) => e.id === p.sourceId))
      .map(({ id, name }) => ({ id, name, reason: "disabled" })),
  };
}

export const snapshot: Route[] = [
  { method: "GET", path: "/api/snapshot", answer: overview },
];
