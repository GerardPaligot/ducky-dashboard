import {
  ChevronRight,
  CircleCheck,
  CircleDashed,
  GitPullRequest,
} from "lucide-react";
import { useState } from "react";
import { OverlapLabel } from "../components/Overlaps.tsx";
import { TaskState } from "../components/TaskState.tsx";
import { prEntry, taskEntry, type Entry } from "../lib/work.ts";
import { assignedTaskIds, taskPRs } from "../../shared/links.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type TaskSource } from "../../shared/schema/tasks.ts";
import { isParentTask, taskErrors, trackerNames } from "../../shared/tasks.ts";

export function ProjectTasks({
  data,
  source,
  open,
}: {
  data: Snapshot;
  source: TaskSource;
  open: (entry: Entry) => void;
}) {
  const subtasks = isParentTask(source);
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
  const activity = new Map<string, boolean>();
  for (const agent of data.agents) {
    for (const id of assignedTaskIds(agent, data)) {
      if (!activity.get(id)) activity.set(id, agent.status === "running");
    }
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
          <span>Agent activity</span>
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
          const working = activity.get(task.id);
          const prs = taskPRs(task.id, data);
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
                    <OverlapLabel entry={taskEntry(task)} data={data} />
                    {!tree && parent && <small>Under {parent.title}</small>}
                    {!task.completed && task.due && (
                      <small>Due {task.due}</small>
                    )}
                    {task.author && <small>Opened by {task.author}</small>}
                  </span>
                </button>
              </div>
              <div>
                {working !== undefined ? (
                  <span className={working ? "status running" : "status"}>
                    <i />
                    {working ? "Working" : "Not working"}
                  </span>
                ) : (
                  <small>No linked agent</small>
                )}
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
