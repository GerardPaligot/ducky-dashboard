import { Check, RotateCcw } from "lucide-react";
import { useState, type ReactNode } from "react";
import { tasksOf } from "../../services/index.ts";
import { isOver } from "../../shared/completions.ts";
import { type ShownTaskEnd } from "../../shared/schema/task-ends.ts";
import { useClick, useOff } from "../lib/clicking.ts";
import { remote } from "../lib/connection.ts";
import { live, type Subject } from "../lib/stage-subject.ts";
import { describeEnd, endEntry, endOf } from "../lib/task-ends.ts";
import { ago, key, taskEntry } from "../lib/work.ts";
import { ClickNote } from "./ClickNotes.tsx";
import { ActButton, Reason, Status } from "./ui.tsx";

// Marks a task as done in the list of the owner, whose command a paired device never runs.

// A button that asks once, in its own place.
function AskFirst({
  children,
  label,
  main,
  off,
  onSure,
  question,
}: {
  children: ReactNode;
  label: string;
  main?: boolean;
  off?: string;
  onSure: () => void;
  question: string;
}) {
  // False after a cancel, which gives the focus back.
  const [asked, ask] = useState<boolean>();
  if (!asked)
    return (
      <ActButton
        className={main ? "primary" : "secondary"}
        autoFocus={asked === false}
        off={off}
        onClick={() => ask(true)}
      >
        {children}
      </ActButton>
    );
  return (
    <div className="ask-first" role="group" aria-label={question}>
      <p>{question}</p>
      <ActButton
        className="primary"
        autoFocus
        off={off}
        onClick={() => {
          ask(undefined);
          onSure();
        }}
      >
        {label}
      </ActButton>
      <button className="secondary" onClick={() => ask(false)}>
        Cancel
      </button>
    </div>
  );
}

const on = (end: ShownTaskEnd) => [key(endEntry(end)), "Task:" + end.taskId];

// What the owner can do about an end that Ducky could not finish.
export function EndActions({ end }: { end: ShownTaskEnd }) {
  const act = useClick();
  const off = useOff(on(end));
  const { id, state, title, tries } = end;
  if (remote || !describeEnd(end).needsYou) return null;
  const answer = (type: "try" | "closed") => () =>
    void act({
      ...{ kind: "taskEnd", title, on: on(end) },
      ...{ request: { type, id, tries }, place: { entry: endEntry(end) } },
      said: () =>
        type === "try"
          ? "Ducky marks the task as done again"
          : "Ducky does nothing more about this task",
    });
  const again = (
    <>
      <RotateCcw />
      Try again
    </>
  );
  return (
    <div className="end-actions">
      {state.kind === "failed" && (
        <ActButton
          className="secondary"
          off={off}
          title={off}
          onClick={answer("try")}
        >
          {again}
        </ActButton>
      )}
      {state.kind === "unknown" && (
        <AskFirst
          question="It can have worked already. Run it again?"
          label="Run it again"
          off={off}
          onSure={answer("try")}
        >
          {again}
        </AskFirst>
      )}
      <ActButton
        className="secondary"
        off={off}
        title={off}
        onClick={answer("closed")}
      >
        <Check />I closed it
      </ActButton>
    </div>
  );
}

// Where the end of a task is, on its own screen and in a panel.
export function TaskEndCard({ end }: { end: ShownTaskEnd }) {
  const { detail, label, tone } = describeEnd(end);
  const at = "at" in end.state ? end.state.at : end.createdAt;
  return (
    <section className="task-now task-end" aria-label="Mark as done">
      <div className="now-head" role="status">
        <Status tone={tone}>{label}</Status>
        <small>{ago(at)}</small>
      </div>
      {detail && <p className="now-text">{detail}</p>}
      {end.url && /^https?:\/\//.test(end.url) && (
        <p>
          <a href={end.url} target="_blank" rel="noreferrer">
            Look at the task
          </a>
        </p>
      )}
      <EndActions end={end} />
      <ClickNote on={[key(endEntry(end))]} />
    </section>
  );
}

// Whether the owner can mark a task as done alone. A workflow or a result that goes on says
// when its work is over.
export const canMark = (subject: Subject) => {
  const { completion, overview, project, task } = subject;
  return (
    !remote &&
    !!project &&
    !!task &&
    !task.completed &&
    !!tasksOf(task.id).commands &&
    !endOf(task.id, overview) &&
    !live(subject) &&
    !(completion && !isOver(completion))
  );
};

export function MarkDone({
  subject,
  main,
}: {
  subject: Subject;
  main?: boolean;
}) {
  const act = useClick();
  const { project, task } = subject;
  const taskKey = ["Task:" + task?.id];
  const off = useOff(taskKey);
  if (!canMark(subject)) return null;
  return (
    <>
      <AskFirst
        question="Mark this task as done in your list? Ducky runs your command for it, once."
        label="Mark as done"
        {...{ main, off }}
        onSure={() =>
          act({
            ...{ kind: "taskEnd", title: task!.title, on: taskKey },
            request: { type: "mark", projectId: project!.id, taskId: task!.id },
            place: { entry: taskEntry(task!) },
            said: () => "Ducky marks the task as done",
          })
        }
      >
        <Check />
        Mark as done
      </AskFirst>
      <Reason>{off}</Reason>
    </>
  );
}
