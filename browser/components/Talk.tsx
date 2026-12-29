import { useMutation } from "@tanstack/react-query";
import { MessagesSquare } from "lucide-react";
import { useRef, useState } from "react";
import { answerNames } from "../../shared/final.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type ShownTalk, type TalkStart } from "../../shared/schema/talks.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { deedNames, talkOfTask } from "../../shared/talks.ts";
import { isLost, openProblem } from "../lib/chats.ts";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { talkLabel, workToTalkAbout } from "../lib/talks.ts";
import { ago, appLink, offIn } from "../lib/work.ts";
import { useOpening } from "./AgentLink.tsx";

const talkTo = "Talk to the Chief of Staff";

// The conversation of a task with the Chief of Staff.
export function Talk({ task }: { task: Task }) {
  // Only the overview has the conversations.
  const { data } = useDucky();
  const section = useRef<HTMLElement>(null);
  const work = workToTalkAbout(task, data);
  const last = talkOfTask(data.talks, task.id);
  // Another agent began the task again.
  const talk =
    last?.state.kind === "over" && work && work !== last.work
      ? undefined
      : last;
  if (!talk && !work) return null;
  const agent = data.agents.find((a) => a.id === talk?.agentId);
  const label = talk && talkLabel(talk);
  return (
    <section
      className="task-talk"
      aria-label="Conversation with the Chief of Staff"
      tabIndex={-1}
      ref={section}
    >
      <h3>Chief of Staff</h3>
      {talk?.after && <p>{talk.after} This one took its place.</p>}
      {label && <p className={label.tone}>{label.text}</p>}
      {talk && agent && talk.state.kind !== "unchecked" && (
        <OpenTalk agent={agent} over={talk.state.kind === "over"} />
      )}
      {work && (!talk || ["failed", "gone"].includes(talk.state.kind)) && (
        // Each conversation that it replaces is another request.
        <StartTalk
          key={talk?.id ?? work}
          work={talk?.work ?? work}
          replaces={talk?.id}
          // Its button goes away.
          done={() => section.current?.focus()}
        />
      )}
    </section>
  );
}

function OpenTalk({ agent, over }: { agent: Agent; over: boolean }) {
  const { data } = useDucky();
  const opening = useOpening();
  const problem = openProblem(agent, data);
  if (problem) return <p>{problem}</p>;
  const link = appLink(agent);
  const face = (
    <>
      <MessagesSquare />
      {over ? "Read the conversation" : talkTo}
    </>
  );
  return link ? (
    <a className="secondary" href={link}>
      {face}
    </a>
  ) : (
    <button
      className="secondary"
      // A disabled button would lose the focus.
      aria-disabled={opening.isPending}
      onClick={() => {
        if (!opening.isPending) opening.mutate(agent);
      }}
    >
      {face}
    </button>
  );
}

function StartTalk({
  work,
  replaces,
  done,
}: Omit<TalkStart, "id"> & { done: () => void }) {
  const { data, notify, refresh, report } = useDucky();
  const home = data.assignments?.find((a) => a.requestId === work)?.projectId;
  const off = offIn(home, data);
  const gone = useGone();
  // A retry repeats this one, so that it never starts two.
  const [id] = useState(() => crypto.randomUUID());
  const messageOf = (error: Error) =>
    isLost(error)
      ? "Ducky gave no answer, so the conversation may have started. Try again."
      : error.message;
  const { mutate, error, isPending, isSuccess } = useMutation({
    mutationFn: () =>
      send(
        "/api/talks",
        { work, id, replaces } satisfies TalkStart,
        "Ducky could not start this conversation.",
      ),
    onSuccess() {
      if (!gone.current) done();
      report("The conversation starts");
    },
    onError(error) {
      if (gone.current) notify(messageOf(error), true);
    },
    onSettled: () => void refresh(),
  });
  if (isSuccess) return <p>The conversation starts.</p>;
  return (
    <>
      {!replaces && (
        <p>
          This starts a conversation about this task. It uses a part of your
          subscription.
        </p>
      )}
      <button
        className="secondary"
        disabled={!!off}
        // The buttons below say it too.
        title={off}
        // A disabled button would lose the focus.
        aria-disabled={isPending || !!off}
        onClick={() => {
          if (!isPending) mutate();
        }}
      >
        <MessagesSquare />
        {isPending
          ? "Starting…"
          : replaces
            ? "Start another conversation"
            : talkTo}
      </button>
      {error && (
        <p role="alert" className="failed">
          {messageOf(error)}
        </p>
      )}
    </>
  );
}

// What the owner asked for in every conversation of the task.
export function Deeds({ actions }: Pick<ShownTalk, "actions">) {
  if (!actions.length) return null;
  return (
    <section className="talk-deeds" aria-labelledby="talk-deeds">
      <h4 id="talk-deeds">What you asked for in the conversation</h4>
      <ol aria-labelledby="talk-deeds">
        {actions.map(({ answer, at, do: deed, text }, i) => (
          <li key={i}>
            <b>
              {deedNames[deed]}
              {answer && ` to ${answerNames[answer]}`}
            </b>{" "}
            <time dateTime={at} title={new Date(at).toLocaleString()}>
              {ago(at)}
            </time>
            {text && <p className="words">{text}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}
