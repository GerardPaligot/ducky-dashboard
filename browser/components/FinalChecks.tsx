import { Check as Done, Copy, RotateCcw, Send, Trash2 } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { askReasons, recommendationOf } from "../../shared/asking.ts";
import {
  reasonLimit,
  type AskReason,
  type Check,
  type CheckEvent,
} from "../../shared/schema/checks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { lastCheck, toTryOf } from "../../shared/final.ts";
import { finalAnswer, mergesItself } from "../../shared/workflows.ts";
import {
  answerLabel,
  eventText,
  targets,
  whatHappened,
} from "../lib/checks.ts";
import { stored } from "../lib/connection.ts";
import { useCopy } from "../lib/copy.ts";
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

// What the owner wrote, to the author or to the final check.
const ownText = (event: CheckEvent) =>
  "text" in event ? event.text : undefined;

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
      {answer?.talk && <p>You asked for this answer in the conversation.</p>}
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
            botOf(event.kind === "sent" ? event.requestId : check.requestId),
          )}
          {ownText(event) && <small>{ago(event.at)}</small>}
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
      {checks.toReversed().map((check, i, all) => (
        // The workflow already says what the last one answered. What the owner wrote stays
        // on screen until a check answers it.
        <FinalCheck
          key={check.requestId}
          check={check}
          open={
            i === 0
              ? !said
              : check.events.some(ownText) &&
                all.slice(0, i).every((c) => !c.answer)
          }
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

// What the owner wrote for one answer, until it is sent. `events` is how many the check had.
type Draft = { check: string; events: number; text: string };

const wasSent = ({ checks = [] }: ShownRun, draft: Draft) =>
  checks
    .find((c) => c.requestId === draft.check)
    ?.events.slice(draft.events)
    .some((e) => ownText(e) === draft.text.trim());

// What the owner can do with the answer of the last final check. This tab of the browser
// keeps what they wrote, and never puts it in the field of another answer.
export function Decision(props: DecisionProps) {
  const { run } = props;
  const name = stored("answers." + run.id);
  const copy = useCopy("Text copied");
  const [drafts, setDrafts] = useState<Draft[]>(() =>
    JSON.parse(sessionStorage.getItem(name) ?? "[]"),
  );
  const unsent = drafts.filter((d) => d.text.trim() && !wasSent(run, d));
  const kept = JSON.stringify(unsent);
  useEffect(() => sessionStorage.setItem(name, kept), [name, kept]);
  const last = finalAnswer(run) && !run.dismissed ? lastCheck(run) : undefined;
  const isHere = ({ check, events }: Draft) =>
    check === last?.requestId && events === last.events.length;
  return (
    <>
      {last && (
        <Answer
          key={`${last.requestId} ${last.events.length}`}
          {...props}
          last={last}
          draft={drafts.find(isHere)?.text}
          write={(text) =>
            setDrafts([
              ...drafts.filter((d) => !isHere(d)),
              ...(text === undefined
                ? []
                : [
                    { check: last.requestId, events: last.events.length, text },
                  ]),
            ])
          }
        />
      )}
      {unsent
        .filter((d) => !isHere(d))
        .map((draft) => (
          <section
            key={`${draft.check} ${draft.events}`}
            className="unsent"
            aria-label="Text that was not sent"
          >
            <h4>Text that was not sent</h4>
            <p>You wrote it for an earlier answer of the final check.</p>
            <p className="words">{draft.text}</p>
            <div className="flex flex-wrap gap-2">
              <button className="secondary" onClick={() => copy(draft.text)}>
                <Copy />
                Copy
              </button>
              <button
                className="secondary"
                onClick={(e) => {
                  // This button goes away.
                  e.currentTarget
                    .closest<HTMLElement>(".task-workflow")
                    ?.focus();
                  setDrafts(drafts.filter((d) => d !== draft));
                }}
              >
                <Trash2 />
                Remove
              </button>
            </div>
          </section>
        ))}
    </>
  );
}

function Answer({
  run,
  source,
  change: { act, busy },
  last,
  draft,
  write,
}: DecisionProps & {
  last: Check;
  // What the owner wrote for it. Undefined as long as the field has what Ducky put there.
  draft?: string;
  write: (draft?: string) => void;
}) {
  const { data, pulls } = useDucky();
  const recommended = recommendationOf(run);
  const sends = recommended?.do === "send" ? recommended : undefined;
  const message = sends?.message ?? "";
  // Not each time that the field gets a text or loses it.
  const [open] = useState(!!draft?.trim());
  const help = useId();
  const state = finalAnswer(run)!;
  const { id, pull } = run;
  const check = last.requestId;
  const text = draft ?? message;
  const words = text.trim();
  // A recommendation is not a text of the owner until they change it.
  const isMine = sends?.own || words !== message;
  const named = (role: "author" | "check", botId?: string) => {
    const name = data.bots?.find((b) => b.id === botId)?.name;
    return name ? `${name}, ${targets[role]}` : targets[role];
  };
  const checker = named("check", run.steps.find((s) => s.id === "final")?.by);
  const home = data.projects?.find((p) => p.id === run.projectId);
  const automatic = !run.byYou && !!home && mergesItself(home.sourceId, data);
  const pr = pulls.find((p) => p.url.toLowerCase() === pull?.url.toLowerCase());
  const merge = pr && (
    <MergeState pr={pr} source={source} main={recommended?.do === "merge"} />
  );
  const answer = (
    <>
      <label>
        {state.kind === "asks"
          ? "Your answer"
          : "What must change, or what to check"}
        <textarea
          value={text}
          maxLength={reasonLimit}
          aria-describedby={help}
          onChange={(e) => {
            const { value } = e.target;
            write(value === message ? undefined : value);
          }}
        />
      </label>
      <div id={help} className="ways">
        {message && draft === undefined && (
          <small>
            {sends?.own
              ? "This is your last text."
              : "This is the recommendation. Change what you want."}
          </small>
        )}
        <small>
          <b>Send to the author</b> gives it to {named("author", run.botId)}. A
          new final check follows.
        </small>
        <small>
          <b>New final check</b>{" "}
          {isMine || !message
            ? `gives it to ${checker}, which looks at all the work again. The author does not get it.`
            : `does not use this recommendation. If you change it, your text goes to ${checker}.`}
          {automatic && " If the answer is Merge, Ducky merges it."}
        </small>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          className={message ? "primary" : "secondary"}
          disabled={busy || !words}
          onClick={() => act({ type: "reply", id, check, text: words })}
        >
          <Send />
          Send to the author
        </button>
        <button
          className={recommended?.do === "check" ? "primary" : "secondary"}
          disabled={busy}
          onClick={() =>
            act({
              ...{ type: "recheck", id, check },
              text: (isMine && words) || undefined,
            })
          }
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
          <details open={open}>
            <summary>Ask for a change, or for a new check</summary>
            {answer}
          </details>
        </>
      )}
    </div>
  );
}
