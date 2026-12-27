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
  // Without an answer, a row has no cost. The overview of the project says why.
  const merged = useProjectCosts(project.id).data?.merged;
  const [filter, setFilter] = useState<"All" | "Open" | "Completed">("All");
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const byId = new Map(data.tasks.map((task) => [task.id, task]));
  const parents = new Set(data.tasks.map((task) => task.parentId));
  const completed = data.tasks.filter((task) => task.completed).length;
  const counts = {
    All: data.tasks.length,
    Open: data.tasks.length - completed,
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
    <>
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
        {data.tasks.map((task) => {
          const parent = task.parentId ? byId.get(task.parentId) : undefined;
          const depth = parent && tree ? (depths.get(parent.id) ?? 0) + 1 : 0;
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
                    {!tree && parent && <small>Under {parent.title}</small>}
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
              : data.tasks.length
                ? "No " + filter.toLowerCase() + " items."
                : subtasks
                  ? "No subtasks to display."
                  : "No tasks to display."}
          </div>
        )}
      </div>
    </>
  );
}
