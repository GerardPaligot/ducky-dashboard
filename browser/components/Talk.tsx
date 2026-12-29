import { useMutation } from "@tanstack/react-query";
import { ArrowUpRight, Bot, MessagesSquare } from "lucide-react";
import { useRef, useState } from "react";
import { answerNames } from "../../shared/final.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type ShownTalk, type TalkStart } from "../../shared/schema/talks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { deedNames } from "../../shared/talks.ts";
import { isLost, openProblem } from "../lib/chats.ts";
import { send } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useGone } from "../lib/gone.ts";
import { joined } from "../lib/stage-line.ts";
import { type Subject } from "../lib/stage-subject.ts";
import { conversationOf } from "../lib/talks.ts";
import { agentEntry, ago, appLink, offIn } from "../lib/work.ts";
import { useOpening } from "./AgentLink.tsx";
import { BotPicture } from "./BotTag.tsx";
import { Reason, Status } from "./ui.tsx";

const chiefName = "Chief of Staff";
const talkTo = "Talk to the " + chiefName;

// The conversation of a task with the Chief of Staff, as one row of its agents.
export function Talk({ subject }: { subject: Subject }) {
  const { data, open } = useDucky();
  const section = useRef<HTMLElement>(null);
  const conversation = conversationOf(subject);
  if (!conversation) return null;
  const { agent, asked, bot, projectId, start, talk, tool, words } =
    conversation;
  const name = bot?.name ?? chiefName;
  const face = (
    <>
      {bot ? <BotPicture picture={bot.picture} /> : <Bot />}
      <b>
        <span>{name}</span>
        <small>
          {joined([
            name !== chiefName && chiefName,
            tool && orchestratorNames[tool],
            asked,
          ])}
        </small>
      </b>
      <Status tone={words.tone ?? ""}>{words.label}</Status>
    </>
  );
  const opens = agent && talk && talk.state.kind !== "unchecked";
  const problem = opens && openProblem(agent, data);
  return (
    <section
      className="task-talk"
      aria-label="Conversation with the Chief of Staff"
      tabIndex={-1}
      ref={section}
    >
      <div className="session">
        {agent ? (
          <button className="row" onClick={() => open(agentEntry(agent))}>
            {face}
          </button>
        ) : (
          <div className="row">{face}</div>
        )}
        {opens && !problem && (
          <OpenTalk agent={agent} over={talk.state.kind === "over"} />
        )}
      </div>
      {words.note && <p className="muted">{words.note}</p>}
      {talk?.after && (
        <p className="muted">{talk.after} This one took its place.</p>
      )}
      {problem && <p className="muted">{problem}</p>}
      {start && (
        // Each conversation that it replaces is another request.
        <StartTalk
          key={start.replaces ?? start.work}
          {...start}
          projectId={projectId}
          // Its button goes away.
          done={() => section.current?.focus()}
        />
      )}
    </section>
  );
}

function OpenTalk({ agent, over }: { agent: Agent; over: boolean }) {
  const opening = useOpening();
  const link = appLink(agent);
  const face = (
    <>
      {over ? "Read the conversation" : talkTo} <ArrowUpRight />
    </>
  );
  return link ? (
    <a className="agent-link" href={link}>
      {face}
    </a>
  ) : (
    <button
      className="agent-link"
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
  projectId,
  done,
}: Omit<TalkStart, "id"> & { projectId?: string; done: () => void }) {
  const { data, notify, refresh, report } = useDucky();
  const off = offIn(projectId, data);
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
        <p className="muted">
          This starts a conversation about this task. It uses a part of your
          subscription.
        </p>
      )}
      <button
        className="secondary"
        disabled={!!off}
        // A disabled button would lose the focus.
        aria-disabled={isPending}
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
      <Reason projectId={projectId}>{off}</Reason>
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
