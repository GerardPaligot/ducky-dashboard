import { CircleCheck, CircleDashed } from "lucide-react";
import type { Task } from "../../shared/schema.ts";
import { Empty } from "../components/ui.tsx";
import type { Open } from "../lib/navigation.ts";
import { taskEntry } from "../lib/work.ts";

export function MyTasks({
  list,
  matches,
  open,
}: {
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
            <b>{t.title}</b>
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
