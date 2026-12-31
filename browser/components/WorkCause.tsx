import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Results } from "../../shared/schema/results.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import { taskHash } from "../lib/navigation.ts";
import { dayText, titleOf } from "../lib/results.ts";
import { CauseFrame } from "./CauseFrame.tsx";
import { ResultState } from "./Results.tsx";
import { useProjectCosts } from "./useCosts.ts";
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
  const form = `verdict:cause:${project.id}:${task.id}`;
  const act = useVerdict(task.title, "Cause saved", form);
  const current = results.workCauses.find((c) => c.item.taskId === task.id);
  const record = (cause?: string) =>
    act({
      ...{ type: "cause-work", projectId: project.id, cause },
      item: { taskId: task.id },
    });
  return (
    <CauseFrame
      {...{ title: task.title, form }}
      current={
        current && (
          <a href={taskHash(project.id, current.cause)}>
            {titleOf(shown, current.cause)}
          </a>
        )
      }
      remove={() => record()}
      offer="Choose the task"
      question="Did another task cause this problem?"
    >
      {(close) => (
        <Finished
          {...{ project, taskId: task.id }}
          choose={(cause) => {
            record(cause);
            close();
          }}
        />
      )}
    </CauseFrame>
  );
}
