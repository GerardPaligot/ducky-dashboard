import { ChevronRight, Send } from "lucide-react";
import { useState } from "react";
import { lastGoal } from "../../shared/goals.ts";
import {
  type Goal as Said,
  type ShownGoal,
} from "../../shared/schema/goals.ts";
import { stored } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { useCorrection } from "../lib/goals.ts";
import { goalEvents } from "../lib/stage-line-history.ts";
import { type Subject } from "../lib/stage-subject.ts";
import { age, since } from "../lib/work.ts";
import { BotTag } from "./BotTag.tsx";
import { OwnWords } from "./FinalChecks.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";

const Rest = ({ goal: { check, excluded } }: { goal: Said }) => (
  <dl>
    <dt>Not included</dt>
    <dd>{excluded}</dd>
    <dt>How it will know</dt>
    <dd>{check}</dd>
  </dl>
);

// What became of the last words of the owner, until the bot says its goal again.
function Answered({ goal }: { goal: ShownGoal }) {
  const last = goal.corrections.at(-1);
  if (last?.failed) return <p className="failed">{last.failed}</p>;
  // A goal that the bot says before it has the words does not answer them.
  const isAnswered =
    !last?.waits && last && Date.parse(last.at) < Date.parse(lastGoal(goal).at);
  if (!last || isAnswered) return null;
  return last.waits ? (
    <p className="waiting">
      The bot does not have your words yet. {last.waits}
    </p>
  ) : (
    <p>The bot has your words. It did not say its goal again yet.</p>
  );
}

// This tab keeps the words with the goal that they answer.
type Draft = { at?: string; text: string };

// What the bot that writes the code understood. It never says that this is right.
export function Goal({ goal }: { goal: ShownGoal }) {
  const { data } = useDucky();
  const kept = stored("goal." + goal.id);
  // The goal that the owner answers, and the words. Without them, the field is closed.
  const [{ at: answered, text: draft }, setDraft] = useState<Draft>(() =>
    JSON.parse(sessionStorage.getItem(kept) ?? '{"text":""}'),
  );
  const area = useKeptFocus<HTMLElement>(answered ? "textarea" : ".goal-title");
  const keep = (next: Draft) => {
    setDraft(next);
    if (next.text.trim()) sessionStorage.setItem(kept, JSON.stringify(next));
    else sessionStorage.removeItem(kept);
  };
  const close = () => keep({ text: "" });
  const { busy, correct, error } = useCorrection({ done: close });
  const last = lastGoal(goal);
  const launch = data.assignments?.find((a) => a.requestId === goal.id);
  const bot = data.bots?.find((b) => b.id === launch?.botId);
  const text = draft.trim();
  return (
    <section
      className="task-goal"
      aria-label="Goal"
      ref={area.ref}
      onFocus={area.onFocus}
      onBlur={area.onBlur}
    >
      <details>
        <summary className="goal-title">
          <ChevronRight />
          {bot && <BotTag bot={bot} />}
          <span>
            <b>Goal:</b> {last.goal}
            {goal.goals.length > 1 && (
              <small> · Changed {since(last.at)}</small>
            )}
          </span>
        </summary>
        <Rest goal={last} />
      </details>
      <div role="status">
        <Answered goal={goal} />
        {answered && answered !== last.at && !busy && (
          <p className="waiting">
            The goal changed while you were writing. Read it before you send.
          </p>
        )}
      </div>
      {answered && (
        <OwnWords
          label="What you meant"
          draft={draft}
          write={(text = "") => keep({ at: answered, text })}
          help="If the bot still works, it gets your words at the end of its turn. Then it says its goal again."
        />
      )}
      {error && answered && (
        <p role="alert" className="failed">
          {error.message}
        </p>
      )}
      {answered ? (
        <div className="now-buttons">
          <button
            className="primary"
            disabled={busy || !text || !goal.open}
            onClick={() => correct({ id: goal.id, at: last.at, text })}
          >
            <Send />
            Send to the bot
          </button>
          <button className="secondary" disabled={busy} onClick={close}>
            Cancel
          </button>
          {!goal.open && !busy && (
            <small>The bot cannot get a correction now.</small>
          )}
        </div>
      ) : (
        goal.open && (
          <button
            className="inline-action"
            onClick={() => keep({ at: last.at, text: "" })}
          >
            Not what I meant
          </button>
        )
      )}
    </section>
  );
}

// Each goal of the bots of a task, and what the owner answered.
export function GoalHistory({ subject }: { subject: Subject }) {
  const events = goalEvents(subject);
  if (!events.length) return null;
  return (
    <ul className="design-history" aria-label="Goals of the bots">
      {events.map((event) => (
        <li key={event.key}>
          <b>{event.label}</b> <small>{age(event.at)}</small>
          <p>{event.goal ? event.goal.goal : event.text}</p>
          {event.goal && <Rest goal={event.goal} />}
        </li>
      ))}
    </ul>
  );
}
