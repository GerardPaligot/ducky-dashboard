import {
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Lightbulb,
} from "lucide-react";
import { useState } from "react";
import { OutsideLabel } from "../components/Outside.tsx";
import { RowTime } from "../components/StepTime.tsx";
import { TaskAgents } from "../components/TaskAgents.tsx";
import { TaskColumns, TaskPulls, TaskRow } from "../components/TaskRow.tsx";
import { TaskState } from "../components/TaskState.tsx";
import { useProjectCosts } from "../components/useCosts.ts";
import { costText } from "../lib/costs.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Open } from "../lib/navigation.ts";
import { workersOf } from "../../shared/state/planned.ts";
import { scaleOf } from "../../shared/state/step-time.ts";
import { plannedTasks, roadmapsOf } from "../../shared/state/steps.ts";
import { isPart } from "../../shared/state/splits.ts";
import { taskEntry } from "../../shared/state/work.ts";
import { taskPRs } from "../../shared/links.ts";
import { type Cost } from "../../shared/schema/costs.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { tasksIn } from "../../services/index.ts";
import { isParentTask } from "../../shared/tasks.ts";

function mergedText(cost: Cost) {
  const { main, more } = costText(cost);
  return ["Cost: " + main, more].filter(Boolean).join(" · ");
}

// The tasks of a project. Those that the plans still have to do are in their cards, above.
export function ProjectTasks({
  data,
  project,
  open,
}: {
  data: Snapshot;
  project: DuckyProject;
  open: Open;
}) {
  const source = project.tasks;
  const subtasks = isParentTask(source);
  const { data: overview, show } = useDucky();
  const planned = plannedTasks(roadmapsOf(project.id, overview));
  const listed = data.tasks.filter((t) => !planned.has(t.id) && !isPart(t));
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
  const workers = workersOf(data);
  const scale = scaleOf(
    listed.map(({ id }) => ({ taskId: id })),
    overview,
  );
  const depths = new Map<string, number>();
  const hidden = new Set<string>();
  const tree = filter === "All";

  return (
    <section>
      <h2 className="flex-wrap">
        {planned.size
          ? "Not in a plan"
          : subtasks
            ? "Subtasks"
            : "Tasks and subtasks"}
        <code>{listed.length}</code>
        <button
          className="secondary ml-auto"
          onClick={() => show({ kind: "idea", project })}
        >
          <Lightbulb />
          New task from an idea
        </button>
      </h2>
      <p className="muted">{tasksIn(source).words.shows}</p>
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
        <TaskColumns first={subtasks ? "Subtask" : "Task"} />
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
            <TaskRow
              key={task.id}
              depth={depth}
              fold={
                tree &&
                parents.has(task.id) && (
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
                )
              }
              lead={
                task.completed ? (
                  <CircleCheck className="done" aria-label="Completed" />
                ) : (
                  <CircleDashed aria-label="Open" />
                )
              }
              title={task.title}
              id={task.id}
              open={() => open(taskEntry(task))}
              agents={
                <TaskAgents
                  task={task}
                  agents={workers.get(task.id) ?? []}
                  see={(line) => open(taskEntry(task), line)}
                />
              }
              pulls={<TaskPulls prs={prs} none="No linked PR" />}
            >
              <TaskState task={task} data={data} />
              {!task.completed && (
                <RowTime about={{ taskId: task.id }} scale={scale} />
              )}
              {under && <small>Under {parent.title}</small>}
              {!task.completed && task.due && <small>Due {task.due}</small>}
              {task.author && (
                <small>
                  <OutsideLabel task={task} row />
                </small>
              )}
              {spent && <small>{mergedText(spent.cost)}</small>}
            </TaskRow>
          );
        })}
        {!counts[filter] && (
          <div className="empty">
            {!data.tasks.length && data.errors[tasksIn(source).errors]
              ? `Could not load ${tasksIn(source).name} tasks.`
              : !listed.length && data.tasks.length
                ? "Every task is in a plan."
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
