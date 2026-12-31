import { useState } from "react";
import { repairsSomething } from "../../shared/results.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Results } from "../../shared/schema/results.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { taskHash } from "../lib/navigation.ts";
import { dayText, titleOf } from "../lib/results.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { ResultState } from "./Results.tsx";
import { useProjectCosts } from "./useCosts.ts";
import { useKeptFocus } from "./useKeptFocus.ts";
import { useVerdict } from "./useResults.ts";

// The tasks that were finished in the last 30 days, without this one.
function Finished({
  project,
  taskId,
  choose,
}: {
  project: DuckyProject;
  taskId: string;
  choose: (cause: string) => void;
}) {
  const { shown } = useDucky();
  const { data, error, refetch } = useProjectCosts(project.id);
  if (!data)
    return error ? (
      <ResultState error={error} retry={() => void refetch()} />
    ) : (
      <p className="muted" role="status">
        Reading…
      </p>
    );
  const month = data.periods.find((p) => p.days === 30)?.mergeDays;
  const works = (month?.days ?? [])
    .flatMap((day) => day.merges)
    .filter((m) => m.taskId !== taskId)
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  if (!works.length)
    return (
      <p className="muted">No other task was finished in the last 30 days.</p>
    );
  return (
    <select
      aria-label="The task that caused it"
      value=""
      onChange={(e) => choose(e.target.value)}
    >
      <option value="" disabled>
        Choose a finished task
      </option>
      {works.map((work) => (
        <option key={work.taskId} value={work.taskId}>
          {titleOf(shown, work.taskId)} · {dayText(work.at)}
        </option>
      ))}
    </select>
  );
}

// Caused by, in a project without a code service: which finished work caused the problem
// that a task repairs. Only the owner says it.
export function WorkCause({
  project,
  task,
  results,
}: {
  project: DuckyProject;
  task: Task;
  results: Results;
}) {
  const { shown } = useDucky();
  const [open, setOpen] = useState(false);
  const form = `verdict:cause:${project.id}:${task.id}`;
  const act = useVerdict(task.title, "Cause saved", form);
  const area = useKeptFocus<HTMLElement>("button");
  const current = results.workCauses.find((c) => c.item.taskId === task.id);
  function record(cause?: string) {
    const item = { taskId: task.id };
    act({ type: "cause-work", projectId: project.id, item, cause });
    setOpen(false);
  }
  const repairs = repairsSomething(task.title);
  return (
    <section className="caused-by" aria-label="Caused by" {...area}>
      {(open || current || repairs) && <h3>Caused by</h3>}
      {current && (
        <p className="cause">
          <a href={taskHash(project.id, current.cause)}>
            {titleOf(shown, current.cause)}
          </a>
          {!open && (
            <>
              <button className="secondary" onClick={() => setOpen(true)}>
                Change
              </button>
              <button className="secondary" onClick={() => record()}>
                Remove
              </button>
            </>
          )}
        </p>
      )}
      {!current &&
        !open &&
        (repairs ? (
          <>
            <p className="muted">
              This seems to repair something. Ducky records nothing without your
              choice.
            </p>
            <button className="secondary" onClick={() => setOpen(true)}>
              Choose the task
            </button>
          </>
        ) : (
          <button className="textbtn" onClick={() => setOpen(true)}>
            Did another task cause this problem?
          </button>
        ))}
      {open && (
        <>
          <Finished project={project} taskId={task.id} choose={record} />
          <button className="textbtn" onClick={() => setOpen(false)}>
            Cancel
          </button>
        </>
      )}
      <ClickNote form={form} />
    </section>
  );
}
