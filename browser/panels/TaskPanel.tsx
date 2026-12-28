import { Dialog } from "@base-ui/react/dialog";
import { ArrowLeft } from "lucide-react";
import { TaskHead, TaskScreen } from "../components/TaskScreen.tsx";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { subjectOf } from "../lib/stage.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Task } from "../../shared/schema/tasks.ts";

// The task that the address names.
function TaskOnScreen() {
  const { close, loading, missing, project, task } = useDucky();
  if (project && task) return <TaskPanel project={project} task={task} />;
  if (loading) return <Dialog.Title>Loading task…</Dialog.Title>;
  return (
    <>
      <Dialog.Title>{missing.title}</Dialog.Title>
      {missing.reason && <p role="alert">{missing.reason}</p>}
      <button className="secondary" onClick={close}>
        <ArrowLeft />
        Back to the project
      </button>
    </>
  );
}

// A task on the page of its project.
function TaskPanel({ project, task }: { project: DuckyProject; task: Task }) {
  const { busy, data, linked, pulls, shown } = useDucky();
  return (
    <>
      <TaskHead label={project.name + " · Task " + task.id} task={task} />
      <TaskScreen
        key={task.id}
        subject={subjectOf(
          { task },
          { busy, project, pulls, overview: data, view: shown },
        )}
        project={project}
        linked={linked}
      />
    </>
  );
}

export const task: Popup<{}> = {
  className: "drawer task-panel",
  Content: TaskOnScreen,
};
