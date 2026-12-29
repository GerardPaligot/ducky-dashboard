import { WrittenDone } from "./FinishedWork.tsx";
import { ArrowUpRight, Check, RotateCcw, Send, Square } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  choicesFor,
  completionState,
  describeCompletion,
  isDue,
  isWritten,
  lastJudged,
  resultOf,
  seenAt,
} from "../../shared/completions.ts";
import {
  completion as wholeCompletion,
  resultLimit,
  type CompletionEvent,
  type ShownCompletion,
} from "../../shared/schema/completions.ts";
import { tasksOf } from "../../services/index.ts";
import { type useResultChange } from "../lib/completions.ts";
import { read } from "../lib/connection.ts";
import { type ResultField, resultFields } from "../lib/drafts.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Subject } from "../lib/stage-subject.ts";
import { completedBy } from "../lib/stage-words.ts";
import { agentEntry, ago } from "../lib/work.ts";
import { Message } from "./Answer.tsx";
import { Because, OwnWords } from "./FinalChecks.tsx";
import { LimitLink } from "./Limits.tsx";
import { GoesOn } from "./Quotas.tsx";

type Change = ReturnType<typeof useResultChange>;

// The field that the card starts with. Without one, its buttons open it.
function firstField(value: ShownCompletion): ResultField | undefined {
  const can = choicesFor(value);
  const state = completionState(value);
  if (can.resume || !describeCompletion(value).needsYou) return;
  if (["question", "silent"].includes(state.kind)) return "send";
  if (state.kind === "asks" && state.recommend?.do === "send") return "send";
  return can.complete ? "comment" : undefined;
}

// What Ducky puts in the field for the agent.
function suggested(value: ShownCompletion) {
  const state = completionState(value);
  if (state.kind === "question") return state.recommend;
  return state.kind === "asks" && state.recommend?.do === "send"
    ? state.recommend.message
    : "";
}

const dayOf = (day: string) =>
  new Date(day + "T00:00:00").toLocaleDateString([], { dateStyle: "long" });

// What the owner can do with the end of a task that needs no pull request.
export function ResultCard({
  completion,
  change: { act, busy },
  subject,
  write: writeTo,
  written: texts,
}: {
  completion: ShownCompletion;
  change: Change;
  subject: Subject;
  // What the owner wrote in each field.
  write: (text?: string, part?: number) => void;
  written: (string | undefined)[];
}) {
  const { open } = useDucky();
  const { events, hold, id, taskId } = completion;
  const written = (field: ResultField) => texts[resultFields[field]];
  const [chosen, choose] = useState<ResultField | undefined>(() =>
    written("send")?.trim()
      ? "send"
      : written("comment") !== undefined
        ? "comment"
        : undefined,
  );
  const can = choicesFor(completion);
  const field = chosen ?? firstField(completion);
  const state = completionState(completion);
  const at = seenAt(completion);
  const result = resultOf(completion);
  const last = events.at(-1);
  const because =
    last?.kind === "question" || last?.kind === "judged"
      ? last.because
      : undefined;
  const launch = subject.overview.assignments?.find((a) => a.requestId === id);
  const agent = subject.overview.agents.find((a) => a.id === launch?.agentId);
  // Only its own answer says what it found.
  const toRead =
    !!agent && (completion.unread || state.kind === "silent") && agent;
  const comment = written("comment") ?? completion.comment ?? "";
  const text = (written("send") ?? suggested(completion)).trim();
  const url = subject.task?.url;
  const main = (name: ResultField | "resume") =>
    name === (can.resume ? "resume" : field) ? "primary" : "secondary";
  const write = (name: ResultField) => (value?: string) =>
    writeTo(value, resultFields[name]);
  return (
    <>
      {because && <Because reason={because} />}
      {state.kind === "kept" && state.until && !isDue(state) && (
        <p>Ducky asks you again on {dayOf(state.until)}.</p>
      )}
      {state.kind === "asks" && state.question && (
        <details className="more">
          <summary>Its reason</summary>
          <p>{state.reason}</p>
        </details>
      )}
      {hold?.queue && (
        <p className="empty:hidden">
          <GoesOn queue={hold.queue} />{" "}
          <LimitLink queue={hold.queue} projectId={completion.projectId} />
        </p>
      )}
      {result && field !== "comment" && (
        <details className="more">
          <summary>The result</summary>
          <Message text={result.result} />
        </details>
      )}
      {field === "comment" && can.complete && (
        <OwnWords
          key="comment"
          label="Comment on the task"
          recommended={completion.comment}
          note="The result"
          most={resultLimit * 2}
          draft={written("comment")}
          write={write("comment")}
          help={
            result?.comment && isWritten(completion) ? (
              <>
                Its agent already{" "}
                <a href={result.comment} target="_blank" rel="noreferrer">
                  wrote the result there
                </a>
                . Ducky writes only what you add here.
              </>
            ) : (
              "Ducky writes it there, marked as written by a robot, then completes the task. An empty field writes nothing."
            )
          }
        />
      )}
      {field === "send" && can.send && (
        <OwnWords
          key="send"
          label={
            state.kind === "question"
              ? "Your answer to the agent"
              : "What the agent must do"
          }
          recommended={suggested(completion)}
          draft={written("send")}
          write={write("send")}
          help="It goes to the same agent, in its own conversation, and gives it no other permission."
        />
      )}
      <div className="now-buttons">
        {can.resume && (
          <button
            className={main("resume")}
            disabled={busy}
            onClick={() => act({ type: "resume", id, at })}
          >
            <RotateCcw />
            Resume
          </button>
        )}
        {can.send && (field === "send" || !can.resume) && (
          <button
            className={main("send")}
            disabled={busy || (field === "send" && !text)}
            onClick={() =>
              field === "send"
                ? act({ type: "send", id, at, text })
                : choose("send")
            }
          >
            <Send />
            {field === "send" ? "Send to the agent" : "Ask for more"}
          </button>
        )}
        {can.complete && (
          <button
            className={main("comment")}
            disabled={busy}
            onClick={() =>
              field === "comment"
                ? act({ type: "complete", id, at, comment: comment.trim() })
                : choose("comment")
            }
          >
            <Check />
            Complete the task
          </button>
        )}
        {can.done && <WrittenDone id={taskId} main={!field && !can.resume} />}
        {can.completeThere && url?.startsWith("https://") && (
          <a href={url} target="_blank" rel="noreferrer">
            Complete it in {tasksOf(taskId).name} <ArrowUpRight />
          </a>
        )}
        {toRead && (
          <button
            className="secondary"
            onClick={() => open(agentEntry(toRead))}
          >
            See its last message
          </button>
        )}
        {can.stop && (
          <button
            className="secondary"
            disabled={busy}
            onClick={() => act({ type: "stop", id, at })}
          >
            <Square />
            Stop
          </button>
        )}
      </div>
    </>
  );
}

type Judged = Extract<CompletionEvent, { kind: "judged" }>;

const answers: Record<Judged["answer"], [string, string]> = {
  complete: ["The check says: complete", "passed"],
  back: ["The check sent it back", "running"],
  keep: ["The check keeps it open", "blue"],
  ask: ["The check asks you", "waiting"],
};

// What happened, in the words of the owner. Undefined for what another one says.
function eventOf(event: CompletionEvent):
  | {
      label: string;
      tone?: string;
      text?: string;
      // It is what an agent wrote, so it can have a format.
      long?: true;
      url?: string;
      more?: string;
    }
  | undefined {
  switch (event.kind) {
    case "finished":
      return {
        ...{ label: "Result", tone: "passed", long: true },
        ...{ text: event.result, url: event.comment },
      };
    case "question":
      return {
        ...{ label: "Its agent asked you", tone: "waiting" },
        ...{ text: event.question, more: "It recommends: " + event.recommend },
      };
    case "silent":
      return { label: "No result", tone: "waiting", text: event.reason };
    case "answered":
      return { label: "Its agent went on after its question" };
    case "sent":
      return {
        label:
          event.by === "you"
            ? "You wrote to its agent"
            : "Its agent got what was missing",
        text: event.text,
      };
    case "judged": {
      const [label, tone] = answers[event.answer];
      return {
        ...{ label, tone, text: event.question ?? event.reason },
        more: event.question
          ? event.reason
          : event.until && `Until ${dayOf(event.until)}.`,
      };
    }
    case "asked":
      return { label: "Ducky asked you", tone: "waiting", text: event.reason };
    case "approved":
      return { label: "You decided to complete it", tone: "passed" };
    case "completed":
      return {
        ...{ label: "Completed", tone: "passed", url: event.comment },
        text: completedBy[event.by],
      };
    case "stopped":
      return { label: "You stopped it" };
    case "resumed":
      return { label: "You resumed it" };
    case "over":
      return { label: "It ended here", text: event.reason };
    case "checking":
    case "closing":
      return;
  }
}

// How a task without a pull request ended, the latest first. It stays after its agent.
export function ResultHistory({ completion }: { completion: ShownCompletion }) {
  const { cut, id } = completion;
  // The lists have only the start of the long texts of one that ended.
  const whole = useQuery({
    queryKey: ["result", id, completion.events.length],
    enabled: !!cut,
    retry: false,
    staleTime: Infinity,
    queryFn: ({ signal }) =>
      read("/api/completions?" + new URLSearchParams({ id }), wholeCompletion, {
        signal,
        failure: "Ducky could not read the whole result.",
      }),
  });
  const { events } = (cut && whole.data) || completion;
  const result = events.findLast((e) => e.kind === "finished");
  const open = [result, lastJudged(completion), events.at(-1)];
  return (
    <section className="final-checks" aria-label="Result">
      {cut && whole.error && (
        <p role="alert" className="failed">
          {whole.error.message}{" "}
          <button className="inline-action" onClick={() => whole.refetch()}>
            Try again
          </button>
        </p>
      )}
      {events.toReversed().map((event) => {
        const said = eventOf(event);
        if (!said) return null;
        const { label, long, more, text, tone, url } = said;
        return (
          <details
            key={event.kind + event.at}
            className="final-check"
            open={open.includes(event)}
          >
            <summary>
              <span className={tone}>{label}</span>
              <span className="muted">{ago(event.at)}</span>
            </summary>
            {text && (long ? <Message text={text} /> : <p>{text}</p>)}
            {more && <p>{more}</p>}
            {url && (
              <p>
                <a href={url} target="_blank" rel="noreferrer">
                  See the comment <ArrowUpRight />
                </a>
              </p>
            )}
          </details>
        );
      })}
    </section>
  );
}
