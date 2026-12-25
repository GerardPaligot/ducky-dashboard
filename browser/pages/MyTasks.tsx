import { CircleCheck, CircleDashed, ListChecks } from "lucide-react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { TaskState } from "../components/TaskState.tsx";
import { Empty } from "../components/ui.tsx";
import { useDucky } from "../lib/ducky.ts";
import { emptyLabel } from "../lib/labels.ts";
import { type View } from "../lib/view.ts";
import { taskEntry } from "../lib/work.ts";

const mine = (data: Snapshot) => data.tasks.filter((t) => !t.linkedOnly);

function MyTasks() {
  const { data, filter, open } = useDucky();
  const { matches } = filter;
  const list = mine(data);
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
        <Empty>
          {list.length
            ? "No matching tasks."
            : emptyLabel("No matching tasks.", data, "asana", "githubTasks")}
        </Empty>
      )}
    </div>
  );
}

export const myTasks: View<"My tasks"> = {
  name: "My tasks",
  icon: ListChecks,
  group: "Delivery",
  count: (data) => mine(data).length,
  filter: true,
  Content: MyTasks,
};
