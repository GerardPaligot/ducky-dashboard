import { RotateCcw, Send } from "lucide-react";
import { type ReactNode } from "react";
import { openBlock, placeOf } from "../../shared/blocked.ts";
import { type Block } from "../../shared/schema/blocks.ts";
import { type ShownDesign } from "../../shared/schema/designs.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { blockedNames } from "../../shared/workflows-words.ts";
import {
  answeredIn,
  blockEventText,
  blockLabel,
  blocksOf,
  isPast,
  type Asking,
} from "../../shared/state/blocked.ts";
import { useDucky } from "../lib/ducky.ts";
import { ago, offIn } from "../../shared/state/work.ts";
import { type useWorkflowChange } from "../lib/workflows.ts";
import { Message } from "./Answer.tsx";
import { Because, OwnWords } from "./FinalChecks.tsx";
import { ActButton, Reason } from "./ui.tsx";

type Work = { design?: ShownDesign; run?: ShownRun };

// Each time that an agent of this task stopped before its step was done, the latest first.
// The one that wrote its design is there too.
export function BlockedAgents(work: Work) {
  const blocks = blocksOf(work);
  if (!blocks.length) return null;
  const now = [work.design, work.run].map((w) => w && openBlock(w)?.block);
  return (
    <section className="blocked-agents" aria-label="Blocked agents">
      <h4>When its agent failed or was blocked</h4>
      {blocks.toReversed().map((block) => (
        <Blocked
          key={block.id}
          block={block}
          open={now.includes(block) && !isPast(block, work)}
          past={isPast(block, work)}
          inDucky={!!work.run?.local}
        />
      ))}
    </section>
  );
}

function Blocked({
  block,
  open,
  past,
  inDucky,
}: {
  block: Block;
  open: boolean;
  past: boolean;
  // Whether the bots review this task in Ducky.
  inDucky: boolean;
}) {
  const { answer, asked, at, events, nothingLeft, said, step, why } = block;
  const { tone, label } = blockLabel(block, past);
  const place = step === "design" ? step : placeOf(block, inDucky);
  return (
    <details className="final-check" open={open}>
      <summary>
        <span className={tone}>{label}</span>
        <span className="muted">
          {blockedNames[place]} · {ago(answer?.at ?? nothingLeft?.at ?? at)}
        </span>
      </summary>
      <p>{why}</p>
      {said.trim() && (
        <>
          <h5>{asked ? "The agent asked" : "The agent wrote"}</h5>
          <Message text={said} />
        </>
      )}
      {answeredIn(block).map(
        ({ because, by, instead, question, reason, text }, i) => (
          <section key={i} className="reply" aria-label={question}>
            <h5>{question}</h5>
            {because && <Because reason={because} />}
            <p className="words">
              <small>
                {by === "you"
                  ? "You"
                  : by
                    ? "The Chief of Staff"
                    : "The Chief of Staff recommends"}
              </small>
              {text}
            </p>
            {instead && (
              <p className="words">
                <small>The Chief of Staff wrote</small>
                {instead}
              </p>
            )}
            <p className="words">
              <small>Why</small>
              {reason}
            </p>
          </section>
        ),
      )}
      {nothingLeft && (
        <p className="words">
          <small>The Chief of Staff says that nothing is left to do</small>
          {nothingLeft.reason}
        </p>
      )}
      {events.map((event) => (
        <p key={event.kind + event.at} className="next">
          {blockEventText(event, block)}
        </p>
      ))}
    </details>
  );
}

// What the owner answers to a blocked agent, starting from what is suggested. Each question
// has its own field.
export function AgentAnswer({
  id,
  asking: { asks, block },
  change: { act, off },
  checks,
  written,
  write,
}: {
  // The work of the task, also while its design is written.
  id: string;
  asking: Asking;
  change: ReturnType<typeof useWorkflowChange>;
  // The project, if a new final check can follow instead, without a word to the agent.
  checks?: string;
  // By the place of the question. Undefined as long as a field has what is suggested.
  written: (string | undefined)[];
  write: (text: string | undefined, part: number) => void;
}) {
  const { data } = useDucky();
  const unable = offIn(checks, data);
  const { message = "", question, questions, reason, yours } = asks;
  const own = questions.flatMap((q, i) => (q.by === "you" ? [i] : []));
  const others = questions.flatMap((q, i) => (q.by === "lead" ? [i] : []));
  const suggested = questions.length ? questions.map((q) => q.text) : [message];
  const words = suggested.map((text, i) => (written[i] ?? text).trim());
  const ready = words.every(Boolean);
  const isEdited = !!yours || words.some((w, i) => w !== suggested[i].trim());
  const help = (
    <>
      {yours && "Ducky could not send it. "}
      It goes to the agent in its own conversation, and gives it no other
      permission.
    </>
  );
  const field = (part: number, label: string, more?: ReactNode) => (
    <OwnWords
      label={label}
      recommended={suggested[part]}
      note={
        yours
          ? "This is your last text"
          : questions[part]?.by === "lead"
            ? ""
            : undefined
      }
      draft={written[part]}
      write={(text) => write(text, part)}
      help={more}
    />
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !off)
          act({ type: "answer", id, block: block.id, answers: words });
      }}
    >
      {/* The reason of Ducky, and not of a question. Without a question, it is above. */}
      {question && questions.every((q) => q.reason !== reason) && (
        <p>{reason}</p>
      )}
      {own.map((part, i) => {
        const { because, question: asked, reason } = questions[part];
        // The card already says a question that is alone.
        const isSaid = own.length === 1 && asked === question;
        return (
          <section key={part} className="question" aria-label={asked}>
            {!isSaid && (
              <h4>
                {own.length > 1 && `${i + 1}. `}
                {asked}
              </h4>
            )}
            {because && <Because reason={because} />}
            <details className="more">
              <summary>Its reason</summary>
              <p>{reason}</p>
            </details>
            {field(
              part,
              own.length > 1
                ? `Your answer ${i + 1}`
                : "Your answer to the agent",
              i === own.length - 1 && help,
            )}
          </section>
        );
      })}
      {!questions.length && field(0, "Your answer to the agent", help)}
      {others.length > 0 && (
        <details className="more">
          <summary>
            The Chief of Staff answered{" "}
            {others.length === 1
              ? "1 other question"
              : `${others.length} other questions`}
          </summary>
          <p>
            The agent gets these answers with yours, as those of the Chief of
            Staff. One that you change is yours.
          </p>
          {others.map((part, i) => (
            <section
              key={part}
              className="question"
              aria-label={questions[part].question}
            >
              <h4>{questions[part].question}</h4>
              <p>{questions[part].reason}</p>
              {field(
                part,
                others.length > 1 ? `Its answer ${i + 1}` : "Its answer",
              )}
            </section>
          ))}
        </details>
      )}
      <div className="now-buttons">
        <ActButton
          className="primary"
          type="submit"
          disabled={!ready}
          off={off}
        >
          <Send />
          {own.length > 1 && !isEdited
            ? "Send all the recommendations"
            : "Send to the agent"}
        </ActButton>
        {checks && (
          <ActButton
            className="secondary"
            disabled={!!unable}
            off={off}
            onClick={() => act({ type: "nothingLeft", id, block: block.id })}
          >
            <RotateCcw />
            New final check
          </ActButton>
        )}
      </div>
      <Reason>{off}</Reason>
      <Reason projectId={checks}>{unable}</Reason>
      {checks && (
        <small className="help">
          <b>New final check</b> is for when nothing is left to do. It reads the
          same commit again, and the agent gets nothing.
        </small>
      )}
    </form>
  );
}
