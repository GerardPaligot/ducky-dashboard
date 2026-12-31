import { ScrollText } from "lucide-react";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { useDucky } from "../lib/ducky.ts";
import {
  changesOf,
  outsideOf,
  outsideStates,
  waitsBecause,
} from "../../shared/state/outside.ts";
import { workersOf } from "../../shared/state/planned.ts";
import { Explain } from "./Explain.tsx";
import { SafetyLink } from "./SafetyLink.tsx";
import { nameOf, runsOnOf } from "../../shared/state/computers.ts";
import { projectFor, taskEntry } from "../../shared/state/work.ts";
import { useConfirmation, useOutsideText } from "./useOutside.ts";

// Who wrote a task, when it is not the owner. A whole row is a button, so it has no icon.
export function OutsideLabel({ task, row }: { task: Task; row?: boolean }) {
  const { data } = useDucky();
  const state = outsideOf(task, data);
  if (!state) return task.author && <span>Opened by {task.author}</span>;
  return (
    <span className="outside-label">
      <b>From outside · {task.author ?? "unknown author"}</b>{" "}
      <span className={state === "confirmed" ? undefined : "waiting"}>
        {outsideStates[state]}
      </span>
      {!row && (
        <>
          {" "}
          <Explain of="outside" />
        </>
      )}
    </span>
  );
}

const works = (task: Task, view: Snapshot) =>
  (workersOf(view).get(task.id) ?? []).some((a) => a.status === "running");

// Why no agent starts on a task, with the way to its text.
export function OutsideNotice({ task, read }: { task: Task; read(): void }) {
  const { data, shown } = useDucky();
  const state = outsideOf(task, data);
  if (task.completed || !state || state === "confirmed") return null;
  return (
    <div className="outside-notice" role="note">
      <p>
        {state === "changed" && works(task, shown)
          ? "The text of this task changed. The agent at work still has the text that you confirmed."
          : waitsBecause(state === "changed")}
      </p>
      <button type="button" className="secondary" onClick={read}>
        <ScrollText />
        Read and confirm
      </button>
    </div>
  );
}

const marks = { same: " ", added: "+", removed: "−" };

// The whole text that an agent will read, as text only: no Markdown and no link.
export function ReadOutside({
  taskId,
  cancel,
  done,
}: {
  taskId: string;
  cancel(): void;
  done(): void;
}) {
  const { data } = useDucky();
  const task = data.tasks.find((t) => t.id === taskId);
  const project = task && projectFor(taskEntry(task), data);
  const where = nameOf(data, runsOnOf(data, project?.sourceId));
  const { data: text, error, isFetching, refetch } = useOutsideText(taskId);
  const { busy, confirm, error: refusal } = useConfirmation({ done });
  return (
    <div className="outside-text">
      {!text && !error && (
        <p role="status" className="muted">
          Reading the text…
        </p>
      )}
      {error && !isFetching && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      {text && (
        <>
          <p>
            Written by <b>{text.author}</b>, who is not in the project. This is
            all of it, also what the page of the task hides.
          </p>
          {text.before && (
            <p>
              You confirmed another text before. <code>+</code> is a new line,
              and <code>−</code> is one that is gone.
            </p>
          )}
          <pre tabIndex={0} aria-label="Text of the task">
            {text.before
              ? changesOf(text.before, text).map(({ kind, line }, i) => (
                  <span key={i} className={kind}>
                    {marks[kind]} {line}
                    {"\n"}
                  </span>
                ))
              : `${text.title}\n\n${text.body}`}
          </pre>
        </>
      )}
      {refusal && (
        <p role="alert" className="failed">
          {refusal.message}
        </p>
      )}
      {text &&
        (text.tooLong ? (
          <p className="waiting">
            This text is too long to confirm. Write a task of your own instead.
          </p>
        ) : (
          <p className="waiting">
            An agent will read this text on {where ?? "your Mac"}, with your
            accounts. <SafetyLink />
          </p>
        ))}
      <div className="flex justify-end gap-2">
        <button type="button" className="secondary" onClick={cancel}>
          Cancel
        </button>
        {error || !text ? (
          <button
            type="button"
            className="primary"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            {isFetching ? "Checking…" : "Check again"}
          </button>
        ) : (
          !text.tooLong && (
            <button
              type="button"
              className="primary"
              disabled={busy || isFetching}
              onClick={() => confirm({ taskId, digest: text.digest })}
            >
              Confirm this text
            </button>
          )
        )}
      </div>
    </div>
  );
}

// The same in the place of a form, which then can start again.
export const ReadInForm = ({
  taskId,
  back,
}: {
  taskId: string;
  back: (to?: string) => void;
}) => (
  <>
    <h2>Read a text from outside</h2>
    <ReadOutside
      taskId={taskId}
      cancel={() => back()}
      done={() => back(".launch-actions button:last-child:enabled")}
    />
  </>
);
