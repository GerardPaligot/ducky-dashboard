import { ArrowRight, ChevronRight, CircleDashed } from "lucide-react";
import { useContext } from "react";
import { useDucky } from "../lib/ducky.ts";
import { extraOf } from "../lib/known.ts";
import { upNext, type Suggestion } from "../../shared/state/next.ts";
import { ago, taskEntry } from "../../shared/state/work.ts";
import { Busy } from "./TaskState.tsx";
import { Empty, Section } from "./ui.tsx";

const blockedNote = (count: number) =>
  count === 0
    ? "No task is blocked."
    : count === 1
      ? "1 task is blocked."
      : `${count} tasks are blocked.`;

export function SuggestionRow({ task, reason, overdue }: Suggestion) {
  const { open } = useDucky();
  return (
    <button className="row task" onClick={() => open(taskEntry(task))}>
      <CircleDashed />
      <b>
        {task.title}
        <small className={"task-state " + (overdue ? "waiting" : "done")}>
          {reason}
        </small>
      </b>
      <span>{task.project}</span>
      <ChevronRight />
    </button>
  );
}

// The tasks that the owner can start now, with the reason of their order.
export function UpNext() {
  const { data, go, show } = useDucky();
  const { ready, blocked, incomplete } = upNext(data, useContext(Busy));
  // The lists of the projects that are not open can be from long ago.
  const oldest = Object.values(extraOf(data).listedAt ?? {}).sort()[0];
  const old =
    oldest && Date.now() - Date.parse(oldest) > 3_600_000
      ? `Some lists were read ${ago(oldest)}.`
      : undefined;
  if (
    !data.projects?.length &&
    !data.unavailable?.some((p) => p.reason !== "removed")
  )
    return (
      <Section title="Up next" count={0}>
        <Empty>
          Link a project to see which of its tasks to start first.
          {data.sources?.length ? (
            <button className="textbtn mx-auto" onClick={() => go("Projects")}>
              Open Projects <ArrowRight />
            </button>
          ) : (
            <button
              className="textbtn mx-auto"
              onClick={() => show({ kind: "addProject" })}
            >
              Add project <ArrowRight />
            </button>
          )}
        </Empty>
      </Section>
    );
  return (
    <Section
      title="Up next"
      count={ready.length}
      note={
        incomplete
          ? "Ducky could not check everything, so this list may be incomplete."
          : old
      }
    >
      {ready.slice(0, 5).map((suggestion) => (
        <SuggestionRow key={suggestion.task.id} {...suggestion} />
      ))}
      {!ready.length && (
        <Empty>
          No task is ready to start.
          {/* After a failure, Ducky does not know that none is blocked. */}
          {(blocked > 0 || !incomplete) && " " + blockedNote(blocked)}
        </Empty>
      )}
    </Section>
  );
}
