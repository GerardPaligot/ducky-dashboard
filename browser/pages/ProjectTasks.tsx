import {
  ChevronRight,
  CircleCheck,
  CircleDashed,
  GitPullRequest,
} from "lucide-react";
import { useState } from "react";
import { TaskAgents } from "../components/TaskAgents.tsx";
import { TaskState } from "../components/TaskState.tsx";
import { useProjectCosts } from "../components/useCosts.ts";
import { costText } from "../lib/costs.ts";
import { useDucky } from "../lib/ducky.ts";
import { plannedTasks, roadmapsOf } from "../lib/steps.ts";
import { prEntry, taskEntry, type Entry } from "../lib/work.ts";
import { assignedTaskIds, taskPRs } from "../../shared/links.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Cost } from "../../shared/schema/costs.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { isParentTask, taskErrors, trackerNames } from "../../shared/tasks.ts";

function mergedText(cost: Cost) {
  const { main, more } = costText(cost);
  return ["Cost: " + main, more].filter(Boolean).join(" · ");
}

// The tasks of a project. Those that a plan still has to do are in its card, above.
export function ProjectTasks({
  data,
  project,
  open,
}: {
  data: Snapshot;
  project: DuckyProject;
  open: (entry: Entry) => void;
}) {
  const source = project.tasks;
  const subtasks = isParentTask(source);
  const planned = plannedTasks(roadmapsOf(project.id, useDucky().data));
  const listed = data.tasks.filter((t) => !planned.has(t.id));
  // Without an answer, a row has no cost. The tab Results says why.
  const merged = useProjectCosts(project.id).data?.merged;
  const [filter, setFilter] = useState<"All" | "Open" | "Completed">("All");
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const byId = new Map(data.tasks.map((task) => [task.id, task]));
  const parents = new Set(listed.map((task) => task.parentId));
  const completed = listed.filter((task) => task.completed).length;
  const counts = {
    All: listed.length,
    Open: listed.length - completed,
    Completed: completed,
  };
  const workers = new Map<string, Agent[]>();
  for (const agent of data.agents) {
    for (const id of assignedTaskIds(agent, data))
      workers.set(id, [...(workers.get(id) ?? []), agent]);
  }
  const depths = new Map<string, number>();
  const hidden = new Set<string>();
  const tree = filter === "All";

  return (
    <section>
      <h2>
        {planned.size
          ? "Not in the plan"
          : subtasks
            ? "Subtasks"
            : "Tasks and subtasks"}
        <code>{listed.length}</code>
      </h2>
      <p className="muted">
        {source.tracker === "github"
          ? "The 200 latest open and 50 latest closed · Everyone who can see the repository can read them"
          : "Section headings and Meta work hidden · Links among the 50 latest open repository PRs"}
      </p>
      <div className="scope flex-wrap" role="group" aria-label="Task status">
        {(["All", "Open", "Completed"] as const).map((name) => (
          <button
            key={name}
            aria-pressed={name === filter}
            onClick={() => setFilter(name)}
          >
            {name} <code>{counts[name]}</code>
          </button>
        ))}
      </div>
      <div className="panel">
        <div className="project-task cols">
          <span>{subtasks ? "Subtask" : "Task"}</span>
          <span>Agents</span>
          <span>Pull request · CI</span>
        </div>
        {listed.map((task) => {
          const parent = task.parentId ? byId.get(task.parentId) : undefined;
          // Without a row above it, a subtask names its parent.
          const under = parent && (!tree || planned.has(parent.id));
          const depth = parent && !under ? (depths.get(parent.id) ?? 0) + 1 : 0;
          depths.set(task.id, depth);
          if (
            tree &&
            parent &&
            (hidden.has(parent.id) || collapsed.has(parent.id))
          ) {
            hidden.add(task.id);
            return null;
          }
          if (!tree && Boolean(task.completed) !== (filter === "Completed"))
            return null;
          const prs = taskPRs(task.id, data);
          const spent = merged?.find((m) => m.taskId === task.id);
          return (
            <div key={task.id} className="project-task">
              <div
                className="task-node"
                style={{ paddingInlineStart: Math.min(depth, 6) * 14 }}
              >
                {tree && parents.has(task.id) && (
                  <button
                    className="task-fold"
                    aria-expanded={!collapsed.has(task.id)}
                    aria-label={"Subtasks of " + task.title}
                    onClick={() =>
                      setCollapsed((old) => {
                        const next = new Set(old);
                        if (next.has(task.id)) next.delete(task.id);
                        else next.add(task.id);
                        return next;
                      })
                    }
                  >
                    <ChevronRight />
                  </button>
                )}
                <button onClick={() => open(taskEntry(task))}>
                  {task.completed ? (
                    <CircleCheck className="done" aria-label="Completed" />
                  ) : (
                    <CircleDashed aria-label="Open" />
                  )}
                  <span>
                    <span>{task.title}</span>
                    <TaskState task={task} data={data} />
                    {under && <small>Under {parent.title}</small>}
                    {!task.completed && task.due && (
                      <small>Due {task.due}</small>
                    )}
                    {task.author && <small>Opened by {task.author}</small>}
                    {spent && <small>{mergedText(spent.cost)}</small>}
                  </span>
                </button>
              </div>
              <div>
                <TaskAgents task={task} agents={workers.get(task.id) ?? []} />
              </div>
              <div>
                {prs.map((p) => (
                  <button key={p.url} onClick={() => open(prEntry(p))}>
                    <GitPullRequest />
                    <code>#{p.number}</code>
                    {p.ci && <span className={p.ci}>{p.ci}</span>}
                  </button>
                ))}
                {!prs.length && <small>No linked PR</small>}
              </div>
            </div>
          );
        })}
        {!counts[filter] && (
          <div className="empty">
            {!data.tasks.length && data.errors[taskErrors[source.tracker]]
              ? `Could not load ${trackerNames[source.tracker]} tasks.`
              : !listed.length && data.tasks.length
                ? "Every task is in the plan."
                : listed.length
                  ? "No " + filter.toLowerCase() + " items."
                  : subtasks
                    ? "No subtasks to display."
                    : "No tasks to display."}
          </div>
        )}
      </div>
    </section>
  );
}
