import { CircleCheck, CircleDashed } from "lucide-react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { TaskState } from "../components/TaskState.tsx";
import { Empty } from "../components/ui.tsx";
import type { Open } from "../lib/navigation.ts";
import { taskEntry } from "../lib/work.ts";

export function MyTasks({
  data,
  list,
  matches,
  open,
}: {
  data: Snapshot;
  list: Task[];
  matches: (text: string) => boolean;
  open: Open;
}) {
  return (
    <div className="panel">
      {list
        .filter((t) => matches(t.title + " " + t.project))
        .map((t) => (
          <button
            className="row task"
            key={t.id}
            onClick={() => open(taskEntry(t))}
          >
            {t.completed ? <CircleCheck /> : <CircleDashed />}
            <b>
              {t.title}
              <TaskState task={t} data={data} />
            </b>
            <span>{t.project}</span>
            <code>{t.due || "No date"}</code>
          </button>
        ))}
      {!list.some((t) => matches(t.title + " " + t.project)) && (
        <Empty>No matching tasks.</Empty>
      )}
    </div>
  );
}
