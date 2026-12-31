import { ArrowUpRight, ChevronRight } from "lucide-react";
import { createContext, useContext } from "react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Relation, type Task } from "../../shared/schema/tasks.ts";
import { tasksOf } from "../../services/index.ts";
import { unknownBlocks } from "../../shared/tasks.ts";
import { type Open } from "../lib/navigation.ts";
import { blockers, taskEntry, taskNote } from "../../shared/state/work.ts";

// The tasks with a working agent. A project's own data leaves out the agents
// that were started outside its workspace.
export const Busy = createContext(new Set<string>());

export function TaskState({ task, data }: { task: Task; data: Snapshot }) {
  const note = taskNote(task, data, useContext(Busy));
  const text = note?.text ?? unknownBlocks(task);
  if (!text) return null;
  return (
    <small className={"task-state " + (note?.tone ?? "idle")}>{text}</small>
  );
}

const uncheckedNote = (count: number) =>
  `Ducky could not check ${count} ${count === 1 ? "task" : "tasks"}.`;

// What a form says before it starts an agent on a task.
export function BlockedBy({ task }: { task: Task }) {
  const waitsFor = blockers(task);
  if (!waitsFor) return null;
  return (
    <div className="blocked-by">
      Blocked by
      <ul>
        {waitsFor.open.map((t) => (
          <li key={t.id}>{t.title}</li>
        ))}
      </ul>
      {waitsFor.unchecked > 0 && uncheckedNote(waitsFor.unchecked)}
    </div>
  );
}

export function RelatedOption({
  task,
  tasks,
  checked,
  onChange,
}: {
  task: Task;
  tasks: Task[];
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  if (!task.parentId && !tasks.some((t) => t.parentId === task.id)) return null;
  return (
    <label className="related-option">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      Include parent and subtask IDs when available
    </label>
  );
}

export function TaskRelations({
  task,
  data,
  open,
}: {
  task: Task;
  data: Snapshot;
  open: Open;
}) {
  if (!task.relations) return null;
  const { blockedBy, blocking } = task.relations;
  const list = (title: string, { tasks, unchecked }: Relation) =>
    tasks.length + unchecked > 0 && (
      <section>
        <h3>{title}</h3>
        {tasks.map((t) => {
          const here = data.tasks.find((x) => x.id === t.id);
          const status = t.completed ? "Completed" : "Open";
          if (here)
            return (
              <button
                key={t.id}
                className="row relation"
                onClick={() => open(taskEntry(here))}
              >
                <b>{t.title}</b>
                <span>{status}</span>
                <ChevronRight />
              </button>
            );
          // It has no address, or none that a browser may open.
          if (!/^https?:\/\//.test(t.url))
            return (
              <div key={t.id} className="row relation">
                <b>{t.title}</b>
                <span>{status}</span>
              </div>
            );
          return (
            <a
              key={t.id}
              className="row relation"
              href={t.url}
              title={"Open " + tasksOf(t.id).name}
              target="_blank"
              rel="noreferrer"
            >
              <b>{t.title}</b>
              <span>{status}</span>
              <ArrowUpRight />
            </a>
          );
        })}
        {unchecked > 0 && <p>{uncheckedNote(unchecked)}</p>}
      </section>
    );
  return (
    <>
      {list("Blocked by", blockedBy)}
      {list("Waiting for this task", blocking)}
    </>
  );
}
