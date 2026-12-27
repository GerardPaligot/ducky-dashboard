import { RotateCcw, Send } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { reasonLimit, type Check } from "../../shared/schema/checks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { lastCheck } from "../../shared/final.ts";
import { finalAnswer } from "../../shared/workflows.ts";
import { answerLabel, eventText, whatHappened } from "../lib/checks.ts";
import { useDucky } from "../lib/ducky.ts";
import { ago, type Entry } from "../lib/work.ts";
import { type useWorkflowChange } from "../lib/workflows.ts";
import { MergeState } from "./Merge.tsx";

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
      {answer?.question && <p>{answer.question}</p>}
      {answer && <p>{answer.reason}</p>}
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

// What the owner can do with the answer of the last final check.
export function Decision({
  run,
  source,
  change: { act, busy },
}: {
  run: ShownRun;
  // The panel to return to.
  source?: Entry;
  change: ReturnType<typeof useWorkflowChange>;
}) {
  const { pulls } = useDucky();
  const [text, setText] = useState("");
  const help = useId();
  const state = finalAnswer(run);
  const check = lastCheck(run)?.requestId;
  if (!state || !check || run.dismissed) return null;
  const { id, pull } = run;
  const pr = pulls.find((p) => p.url.toLowerCase() === pull?.url.toLowerCase());
  const merge = pr && <MergeState pr={pr} source={source} />;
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
        It goes to the bot that wrote the code. A new final check follows.
      </small>
      <div className="flex flex-wrap gap-2">
        <button
          className="secondary"
          disabled={busy || !text.trim()}
          onClick={() => act({ type: "reply", id, check, text: text.trim() })}
        >
          <Send />
          Send to the author
        </button>
        <button
          className="secondary"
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
          {state.question && <p>{state.reason}</p>}
          {answer}
          {merge}
        </>
      ) : (
        <>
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
