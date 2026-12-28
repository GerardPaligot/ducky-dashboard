import { Check as Done, RotateCcw, Send } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { askReasons, recommendationOf } from "../../shared/asking.ts";
import {
  reasonLimit,
  type AskReason,
  type Check,
} from "../../shared/schema/checks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { lastCheck, toTryOf } from "../../shared/final.ts";
import { finalAnswer } from "../../shared/workflows.ts";
import { answerLabel, eventText, whatHappened } from "../lib/checks.ts";
import { useDucky } from "../lib/ducky.ts";
import { ago, type Entry } from "../lib/work.ts";
import { type useWorkflowChange } from "../lib/workflows.ts";
import { MergeState } from "./Merge.tsx";

// Which of the few reasons a question has.
export const Because = ({ reason }: { reason: AskReason }) => (
  <p className="because">
    <small>Why it asks you</small>
    {askReasons[reason].label}.
  </p>
);

// What was decided without the owner, one sentence each.
export function Decisions({ check }: { check?: Check }) {
  const { decisions = [] } = check?.answer ?? {};
  if (!decisions.length) return null;
  return (
    <section className="decisions" aria-label="Decisions">
      <h5>What the Chief of Staff decided</h5>
      <ul>
        {decisions.map((text, i) => (
          <li key={i}>{text}</li>
        ))}
      </ul>
    </section>
  );
}

// What only the owner can check, once the work is merged.
export function ToTry({
  run,
  change: { act, busy },
}: {
  run: ShownRun;
  change: ReturnType<typeof useWorkflowChange>;
}) {
  const text = toTryOf(run);
  return text ? (
    <section className="final-decision" aria-label="To try yourself">
      <h4>To try yourself</h4>
      <p>{text}</p>
      <button
        className="primary"
        disabled={busy}
        onClick={() =>
          act({ type: "tried", id: run.id, check: lastCheck(run)!.requestId })
        }
      >
        <Done />
        Mark as done
      </button>
    </section>
  ) : null;
}

// One final check: its answer for its commit, the reason, and what happened next.
export function FinalCheck({
  check,
  open,
  title,
  children,
}: {
  check: Check;
  open?: boolean;
  // What it is about, in a list of several pull requests.
  title?: string;
  children?: ReactNode;
}) {
  const { data } = useDucky();
  const { answer, at, head } = check;
  const { tone, label } = answerLabel(check);
  const botOf = (requestId: string) => {
    const launch = data.assignments?.find((a) => a.requestId === requestId);
    return data.bots?.find((b) => b.id === launch?.botId)?.name;
  };
  return (
    <details className="final-check" open={open}>
      <summary>
        <span className={tone}>{label}</span>
        {title && <b>{title}</b>}
        <span className="muted">
          <code title="The commit that was checked">{head.slice(0, 7)}</code> ·{" "}
          {ago(answer?.at ?? at)}
        </span>
      </summary>
      {answer?.because && <Because reason={answer.because} />}
      {answer?.question && (
        <p>
          {answer.kind === "back" && "It keeps a question for you: "}
          {answer.question}
        </p>
      )}
      {answer && <p>{answer.reason}</p>}
      <Decisions check={check} />
      {answer?.toTry && (
        <p>
          <b>To try yourself</b> {answer.toTry}
          {check.tried && ` You marked it as done ${ago(check.tried)}.`}
        </p>
      )}
      {label === "Checking" && <p>Its agent did not answer yet.</p>}
      {whatHappened(check).map((event) => (
        <p key={event.kind + event.at} className="next">
          {eventText(
            event,
            event.kind === "sent" ? botOf(event.requestId) : undefined,
          )}
        </p>
      ))}
      {children}
    </details>
  );
}

// Every final check of a task, the latest first.
export function FinalChecks({ run }: { run: ShownRun }) {
  const { checks = [] } = run;
  const said = !!finalAnswer(run) && !run.dismissed;
  return (
    <div className="final-checks">
      {checks.toReversed().map((check, i) => (
        // The workflow already says what the last one answered.
        <FinalCheck
          key={check.requestId}
          check={check}
          open={i === 0 && !said}
        />
      ))}
    </div>
  );
}

type DecisionProps = {
  run: ShownRun;
  // The panel to return to.
  source?: Entry;
  change: ReturnType<typeof useWorkflowChange>;
};

// What the owner can do with the answer of the last final check. The text of one question
// never stays for the next one.
export function Decision(props: DecisionProps) {
  const { run } = props;
  const last = lastCheck(run);
  return finalAnswer(run) && last && !run.dismissed ? (
    <Answer
      key={`${last.requestId} ${last.events.length}`}
      {...props}
      last={last}
    />
  ) : null;
}

function Answer({
  run,
  source,
  change: { act, busy },
  last,
}: DecisionProps & { last: Check }) {
  const { pulls } = useDucky();
  const recommended = recommendationOf(run);
  const message = recommended?.do === "send" ? recommended.message : "";
  const [text, setText] = useState(message);
  const help = useId();
  const state = finalAnswer(run)!;
  const { id, pull } = run;
  const check = last.requestId;
  const pr = pulls.find((p) => p.url.toLowerCase() === pull?.url.toLowerCase());
  const merge = pr && (
    <MergeState pr={pr} source={source} main={recommended?.do === "merge"} />
  );
  const answer = (
    <>
      <label>
        {state.kind === "asks" ? "Your answer" : "What must change"}
        <textarea
          value={text}
          maxLength={reasonLimit}
          aria-describedby={help}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <small id={help}>
        {message && "This is the recommendation. Change what you want. "}It goes
        to the bot that wrote the code. A new final check follows.
      </small>
      <div className="flex flex-wrap gap-2">
        <button
          className={message ? "primary" : "secondary"}
          disabled={busy || !text.trim()}
          onClick={() => act({ type: "reply", id, check, text: text.trim() })}
        >
          <Send />
          Send to the author
        </button>
        <button
          className={recommended?.do === "check" ? "primary" : "secondary"}
          disabled={busy}
          onClick={() => act({ type: "recheck", id, check })}
        >
          <RotateCcw />
          New final check
        </button>
      </div>
    </>
  );
  return (
    <div className="final-decision">
      {state.kind === "asks" ? (
        <>
          {/* The question is already above. */}
          {state.because && <Because reason={state.because} />}
          {state.question && <p>{state.reason}</p>}
          <Decisions check={last} />
          {recommended?.do === "merge" ? (
            <>
              <p>The Chief of Staff recommends to merge it.</p>
              {merge}
              {answer}
            </>
          ) : (
            <>
              {recommended?.do === "check" && (
                <p>
                  Nobody checked the work as it is now. Ducky recommends a new
                  final check.
                </p>
              )}
              {answer}
              {merge}
            </>
          )}
        </>
      ) : (
        <>
          <Decisions check={last} />
          {merge}
          <details>
            <summary>Ask for a change, or for a new check</summary>
            {answer}
          </details>
        </>
      )}
    </div>
  );
}
