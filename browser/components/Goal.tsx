import { ClickNote } from "./ClickNotes.tsx";
import { ChevronRight, Send } from "lucide-react";
import { isAnswered, lastGoal, sameGoal } from "../../shared/goals.ts";
import {
  type Goal as Said,
  type ShownGoal,
} from "../../shared/schema/goals.ts";
import { type Drafts, type GoalDraft } from "../lib/drafts.ts";
import { useDucky } from "../lib/ducky.ts";
import { useCorrection } from "../lib/goals.ts";
import { goalEvents } from "../../shared/state/stage-line-history.ts";
import { type Subject } from "../../shared/state/stage-subject.ts";
import { age, since } from "../../shared/state/work.ts";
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
  if (!last || isAnswered(goal)) return null;
  return last.waits ? (
    <p className="waiting">
      The bot does not have your words yet. {last.waits}
    </p>
  ) : (
    <p>The bot has your words. It did not say its goal again yet.</p>
  );
}

// What the bot that writes the code understood. It never says that this is right.
export function Goal({ drafts, goal }: { drafts: Drafts; goal: ShownGoal }) {
  const { data } = useDucky();
  // The goal that the owner answers, and the words.
  const { at: answered, text: draft } = drafts.ofGoal(goal.id);
  const keep = (next: GoalDraft) => drafts.writeGoal(goal.id, next);
  const close = () => keep({ text: "" });
  const last = lastGoal(goal);
  const before = goal.goals.at(-2);
  const launch = data.assignments?.find((a) => a.requestId === goal.id);
  const { correct, off, on } = useCorrection(goal.id, last.goal);
  // The words are back after a failure.
  const writes = answered && !off;
  const area = useKeptFocus<HTMLElement>(writes ? "textarea" : ".goal-title");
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
            {before && (
              <small>
                {" "}
                · {sameGoal(before, last) ? "Said again" : "Changed"}{" "}
                {since(last.at)}
              </small>
            )}
          </span>
        </summary>
        <Rest goal={last} />
      </details>
      <div role="status">
        <Answered goal={goal} />
        {writes && answered !== last.at && (
          <p className="waiting">
            The goal changed while you were writing. Read it before you send.
          </p>
        )}
      </div>
      {writes && (
        <OwnWords
          label="What you meant"
          draft={draft}
          write={(text = "") => keep({ at: answered, text })}
          help="If the bot still works, it gets your words at the end of its turn. Then it says its goal again."
        />
      )}
      <ClickNote on={on} />
      {writes ? (
        <div className="now-buttons">
          <button
            className="primary"
            disabled={!text || !goal.open}
            onClick={() => correct({ id: goal.id, at: last.at, text }, close)}
          >
            <Send />
            Send to the bot
          </button>
          <button className="secondary" onClick={close}>
            Cancel
          </button>
          {!goal.open && <small>The bot cannot get a correction now.</small>}
        </div>
      ) : (
        goal.open &&
        !off && (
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
