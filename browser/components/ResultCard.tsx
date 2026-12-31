import { WrittenDone } from "./FinishedWork.tsx";
import {
  ArrowUpRight,
  Check,
  Play,
  RotateCcw,
  Send,
  Square,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  choicesFor,
  completionState,
  describeCompletion,
  evaluationOf,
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
import { isOpenSplit, partOfTask } from "../../shared/splits.ts";
import { decisionLabels } from "../../shared/evaluations.ts";
import { type Evaluation } from "../../shared/schema/ideas.ts";
import { tasksOf } from "../../services/index.ts";
import { type useResultChange } from "../lib/completions.ts";
import { read } from "../lib/connection.ts";
import { type ResultField, resultFields } from "../lib/drafts.ts";
import { useDucky } from "../lib/ducky.ts";
import { useTask } from "../lib/task.ts";
import { type Subject } from "../../shared/state/stage-subject.ts";
import { completedBy } from "../../shared/state/stage-words.ts";
import {
  agentEntry,
  ago,
  projectProblem,
  type Entry,
} from "../../shared/state/work.ts";
import { Message } from "./Answer.tsx";
import { EvaluationLines, EvaluationProofs } from "./Evaluation.tsx";
import { Because, OwnWords } from "./FinalChecks.tsx";
import { LimitLink } from "./Limits.tsx";
import { GoesOn } from "./Quotas.tsx";
import { Reason, ActButton } from "./ui.tsx";

type Change = ReturnType<typeof useResultChange>;

// A list that the owner reads with a command has no place for a comment.
const takesComment = ({ taskId }: Pick<ShownCompletion, "taskId">) =>
  !!tasksOf(taskId).completes;

// The field that the card starts with. Without one, its buttons open it.
function firstField(value: ShownCompletion): ResultField | undefined {
  const can = choicesFor(value);
  const state = completionState(value);
  if (can.resume || !describeCompletion(value).needsYou) return;
  if (["question", "silent"].includes(state.kind)) return "send";
  if (state.kind === "asks" && state.recommend?.do === "send") return "send";
  if (state.kind === "evaluated") return;
  return can.complete && takesComment(value) ? "comment" : undefined;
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
  change: { act, off },
  source,
  subject,
  write: writeTo,
  written: texts,
}: {
  completion: ShownCompletion;
  change: Change;
  // The panel to return to.
  source?: Entry;
  subject: Subject;
  // What the owner wrote in each field.
  write: (text?: string, part?: number) => void;
  written: (string | undefined)[];
}) {
  const { data, open, project: shown, show } = useDucky();
  const { events, hold, id, projectId, taskId } = completion;
  const written = (field: ResultField) => texts[resultFields[field]];
  const [chosen, choose] = useState<ResultField | undefined>(() =>
    written("send")?.trim()
      ? "send"
      : written("comment") !== undefined
        ? "comment"
        : undefined,
  );
  const can = choicesFor(completion);
  const part = partOfTask(taskId, data.splits);
  const field = chosen ?? firstField(completion);
  const state = completionState(completion);
  const at = seenAt(completion);
  const idea = state.kind === "evaluated" ? state : undefined;
  const home = data.projects?.find((p) => p.id === projectId);
  const detail = useTask(
    idea && completion.digest ? home : undefined,
    taskId,
    true,
    shown?.id !== projectId,
  );
  const digest = detail.data?.task.digest;
  const isOlder = !!digest && digest !== completion.digest;
  // The lists of a project with a task list do not have the text that the owner wrote in Ducky.
  const own = !!idea && !!tasksOf(taskId).own;
  const work = {
    ...(subject.task ?? { id: taskId, title: completion.title, url: "" }),
    ...(own && { text: detail.data?.task.text }),
  };
  const problem = !home
    ? "Its project is unavailable."
    : own && detail.isError && !work.text
      ? "Ducky cannot read the text of this idea. Refresh the page."
      : projectProblem(home, data);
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
  // What the decision advises.
  const advised = !idea
    ? undefined
    : idea.decision === "dont"
      ? "comment"
      : idea.decision === "later"
        ? "leave"
        : "start";
  const takes = takesComment(completion);
  const first = can.resume
    ? "resume"
    : (field ?? advised ?? (can.complete && !takes ? "comment" : undefined));
  const main = (name: typeof first) =>
    name === first ? "primary" : "secondary";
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
      {idea && (
        <>
          {/* The first words are then about what holds it back. */}
          {(hold?.note || completion.restored || idea.problem) && (
            <p>{idea.reason}</p>
          )}
          {isOlder && (
            <p className="waiting">
              This answer is about the older text of the task.
            </p>
          )}
          <EvaluationLines value={idea} />
          <EvaluationProofs value={idea} />
        </>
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
          note={idea ? "The answer" : "The result"}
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
          <ActButton
            className={main("resume")}
            off={off}
            onClick={() => act({ type: "resume", id, at })}
          >
            <RotateCcw />
            Resume
          </ActButton>
        )}
        {can.start && (
          <button
            className={main("start")}
            disabled={!!problem || (own && !work.text)}
            onClick={() =>
              show({
                ...{ kind: "launch", reuse: false, projectId, from: source },
                task: work,
              })
            }
          >
            <Play />
            Start the work
          </button>
        )}
        {can.send && (field === "send" || !can.resume) && (
          <ActButton
            className={main("send")}
            disabled={field === "send" && !text}
            off={off}
            onClick={() =>
              field === "send"
                ? act({ type: "send", id, at, text })
                : choose("send")
            }
          >
            <Send />
            {field === "send" ? "Send to the agent" : "Ask for more"}
          </ActButton>
        )}
        {can.complete && (
          <ActButton
            className={main("comment")}
            off={off}
            onClick={() =>
              field === "comment" || !takes
                ? act({
                    ...{ type: "complete", id, at },
                    comment: takes ? comment.trim() : "",
                  })
                : choose("comment")
            }
          >
            <Check />
            Complete the task
          </ActButton>
        )}
        {can.done && (
          <WrittenDone
            id={taskId}
            main={!first || (first === "comment" && !field)}
          />
        )}
        {can.completeThere && url?.startsWith("https://") && (
          <a href={url} target="_blank" rel="noreferrer">
            Complete it in {tasksOf(taskId).name} <ArrowUpRight />
          </a>
        )}
        {can.leave && (
          <ActButton
            className={main("leave")}
            off={off}
            onClick={() => act({ type: "leave", id, at })}
          >
            Leave it open
          </ActButton>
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
          <ActButton
            className="secondary"
            off={off}
            onClick={() => act({ type: "stop", id, at })}
          >
            <Square />
            Stop
          </ActButton>
        )}
      </div>
      <Reason>{off}</Reason>
      {part && can.done && (
        <p>
          This part needs no change.
          {isOpenSplit(part.split) &&
            part.split.parts.some((p) => p.state.kind === "waiting") &&
            " The next part can then start."}
        </p>
      )}
      {can.start && <Reason projectId={projectId}>{problem}</Reason>}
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
      idea?: Evaluation;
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
    case "evaluated":
      return {
        ...{ label: decisionLabels[event.decision], tone: "blue" },
        ...{ text: event.reason, idea: event },
      };
    case "left":
      return { label: "You left the task open" };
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
      return event.chose
        ? { label: "You started the work", tone: "passed" }
        : { label: "It ended here", text: event.reason };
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
  const evaluation = evaluationOf({ events });
  const open = [result, evaluation, lastJudged(completion), events.at(-1)];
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
        const { idea, label, long, more, text, tone, url } = said;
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
            {idea && (
              <>
                <EvaluationLines value={idea} />
                <EvaluationProofs value={idea} />
              </>
            )}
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
