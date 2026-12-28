import { Dialog } from "@base-ui/react/dialog";
import { ArrowLeft } from "lucide-react";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { TaskDetails } from "./Details.tsx";

// The task that the address names.
function TaskOnScreen() {
  const { close, linked, loading, missing, project, shown, task } = useDucky();
  if (project && task)
    return (
      <TaskDetails
        entry={{ kind: "Task", value: task }}
        data={shown}
        project={project}
        linked={linked}
      />
    );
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

export const task: Popup<{}> = {
  className: "drawer task-panel",
  Content: TaskOnScreen,
};
