import { ArrowUpRight, ChevronRight } from "lucide-react";
import { createContext, useContext } from "react";
import {
  type Relation,
  type Snapshot,
  type Task,
} from "../../shared/schema.ts";
import { trackerNames, trackerOf } from "../../shared/tasks.ts";
import { type Open } from "../lib/navigation.ts";
import { blockers, stateLabel, taskEntry, taskState } from "../lib/work.ts";

// The tasks with a working agent. A project's own data leaves out the agents
// that were started outside its workspace.
export const Busy = createContext(new Set<string>());

export function TaskState({ task, data }: { task: Task; data: Snapshot }) {
  const state = taskState(task, data, useContext(Busy));
  if (!state) return null;
  return (
    <small
      className={"task-state " + (state.kind === "ready" ? "done" : "waiting")}
    >
      {stateLabel(state)}
    </small>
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
  disabled,
  onChange,
}: {
  task: Task;
  tasks: Task[];
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  if (!task.parentId && !tasks.some((t) => t.parentId === task.id)) return null;
  return (
    <label className="related-option">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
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
          return (
            <a
              key={t.id}
              className="row relation"
              href={t.url || undefined}
              title={"Open " + trackerNames[trackerOf(t.id)]}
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
