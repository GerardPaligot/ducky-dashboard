import { ArrowUpRight, Bot, MessagesSquare } from "lucide-react";
import { useState } from "react";
import { answerNames } from "../../shared/final.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type ShownTalk, type TalkStart } from "../../shared/schema/talks.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { deedNames } from "../../shared/talks.ts";
import { openProblem } from "../lib/chats.ts";
import { onTalk, useClick, useFailed, useOff } from "../lib/clicking.ts";
import { useDucky } from "../lib/ducky.ts";
import { FormContext, openForm, useForm, useKept } from "../lib/forms.ts";
import { joined } from "../../shared/state/stage-line.ts";
import { type Subject } from "../../shared/state/stage-subject.ts";
import { chiefName, conversationOf } from "../../shared/state/talks.ts";
import {
  agentEntry,
  ago,
  appLink,
  offIn,
  taskEntry,
} from "../../shared/state/work.ts";
import { useOpening } from "./AgentLink.tsx";
import { BotPicture } from "./BotTag.tsx";
import { ClickNote, ClickState } from "./ClickNotes.tsx";
import { ActButton, Reason, Status } from "./ui.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";

const talkTo = "Talk to the " + chiefName;

// The conversation of a task with the Chief of Staff, as one row of its agents.
export function Talk({ subject }: { subject: Subject }) {
  const { data, open } = useDucky();
  // The button goes away once Ducky has the conversation.
  const focus = useKeptFocus<HTMLDivElement>(".task-talk");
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
      <ClickState on={start ? onTalk(start.work) : []}>
        <Status tone={words.tone ?? ""}>{words.label}</Status>
      </ClickState>
    </>
  );
  const opens = agent && talk && talk.state.kind !== "unchecked";
  const problem = opens && openProblem(agent, data);
  return (
    <div {...focus}>
      <section
        className="task-talk"
        aria-label="Conversation with the Chief of Staff"
        tabIndex={-1}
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
          <StartTalk
            key={start.replaces ?? start.work}
            {...{ ...start, projectId, task: subject.task }}
          />
        )}
      </section>
    </div>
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
      {opening.wait ?? face}
    </button>
  );
}

type StartProps = Omit<TalkStart, "id"> & { projectId?: string; task?: Task };

// Each conversation that it replaces is another request, so it is another form.
function StartTalk(props: StartProps) {
  const { data } = useDucky();
  const form = `talk:${props.work}:${props.replaces ?? ""}`;
  const failed = useFailed({ form });
  useState(() => openForm(form, data, failed?.phase === "unsure"));
  return (
    <FormContext value={form}>
      <StartButton {...props} />
    </FormContext>
  );
}

function StartButton({ work, replaces, projectId, task }: StartProps) {
  const { data } = useDucky();
  const act = useClick();
  const form = useForm();
  const on = onTalk(work);
  const off = useOff(on);
  // A retry repeats this one, so that it never starts two.
  const [id] = useKept("id", () => crypto.randomUUID(), { text: true });
  const without = offIn(projectId, data);
  return (
    <>
      {!replaces && (
        <p className="muted">
          This starts a conversation about this task. It uses a part of your
          subscription.
        </p>
      )}
      <ActButton
        className="secondary"
        disabled={!!without}
        off={off}
        onClick={() =>
          act({
            ...{ kind: "talk", request: { work, id, replaces }, on, form },
            title: task?.title ?? chiefName,
            again: task && { entry: taskEntry(task), line: "agents" },
            said: () => "The conversation starts",
          })
        }
      >
        <MessagesSquare />
        {replaces ? "Start another conversation" : talkTo}
      </ActButton>
      <Reason projectId={projectId}>{without ?? off}</Reason>
      <ClickNote on={on} isHere />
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
