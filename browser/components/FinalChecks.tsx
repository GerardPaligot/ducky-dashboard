import { Reason, ActButton } from "./ui.tsx";
import { DoneButton, FinishedWork, TakeWork } from "./FinishedWork.tsx";
import { Check as Done, Copy, RotateCcw, Send, Trash2 } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { askReasons, recommendationOf } from "../../shared/asking.ts";
import {
  reasonLimit,
  type AskReason,
  type Check,
  type CheckEvent,
} from "../../shared/schema/checks.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { askOf, lastCheck, toTryOf } from "../../shared/final.ts";
import { reportLabel } from "../../shared/reports.ts";
import { imagesKey } from "../../shared/screenshots.ts";
import { type ShownReport } from "../../shared/schema/reports.ts";
import { mergesItself } from "../../shared/workflows-deciders.ts";
import { finalAnswer } from "../../shared/workflows-runs.ts";
import {
  answerLabel,
  eventText,
  targets,
  whatHappened,
} from "../lib/checks.ts";
import { useCopy } from "../lib/copy.ts";
import { type Draft } from "../lib/drafts.ts";
import { useDucky } from "../lib/ducky.ts";
import { ago, type Entry, offIn } from "../../shared/state/work.ts";
import { type useWorkflowChange } from "../lib/workflows.ts";
import { MergeButton, MergeNote } from "./Merge.tsx";
import { ProofResult } from "./ProofList.tsx";
import { reportTone } from "./Reports.tsx";
import { FirstScreenshots } from "./Screenshots.tsx";
import { StepBot } from "./Steps.tsx";

// Which of the few reasons a question has.
export const Because = ({ reason }: { reason: AskReason }) => (
  <p className="because">
    <small>Why it asks you</small>
    {askReasons[reason].label}.
  </p>
);

// What was decided without the owner, one sentence each.
const Decisions = ({ decisions = [] }: { decisions?: string[] }) =>
  decisions.length > 0 && (
    <div className="decisions">
      <h5>What the Chief of Staff decided</h5>
      <ul>
        {decisions.map((text, i) => (
          <li key={i}>{text}</li>
        ))}
      </ul>
    </div>
  );

// What only the owner can check, once the work is merged.
export function ToTry({
  run,
  change: { act, off },
}: {
  run: ShownRun;
  change: ReturnType<typeof useWorkflowChange>;
}) {
  const text = toTryOf(run);
  return text ? (
    <section aria-label="To try yourself">
      <h4>To try yourself</h4>
      <p>{text}</p>
      <ActButton
        className="primary"
        off={off}
        onClick={() =>
          act({ type: "tried", id: run.id, check: lastCheck(run)!.requestId })
        }
      >
        <Done />
        Mark as done
      </ActButton>
      <Reason>{off}</Reason>
    </section>
  ) : null;
}

// What a check asked for because a proof was missing, who looks for it, and what came back.
function Asked({
  check,
  reports,
  seeReports,
}: {
  check: Check;
  reports?: ShownReport[];
  seeReports?: () => void;
}) {
  const { data } = useDucky();
  const asks = askOf(check);
  if (!asks) return null;
  const sent = check.events.find((e) => e.kind === "sent");
  const launch = data.assignments?.find((a) => a.requestId === sent?.requestId);
  const report = reports?.find((r) => r.id === sent?.requestId);
  return (
    <section aria-label="What it asked for">
      <h5>What it asked for</h5>
      <ul className="points">
        {asks.points.map((point, i) => (
          <li key={i}>{point}</li>
        ))}
      </ul>
      {(launch?.botId || report) && (
        <p>
          <StepBot
            by={report?.by ?? launch?.botId}
            use={report?.use ?? launch?.profile}
          />{" "}
          {report ? (
            <>
              <span className={reportTone(report)}>{reportLabel(report)}</span>{" "}
              {seeReports && (
                <button className="inline-action" onClick={seeReports}>
                  See the reports
                </button>
              )}
            </>
          ) : (
            "got these points."
          )}
        </p>
      )}
    </section>
  );
}

// What the owner wrote, to the author or to the final check.
const ownText = (event: CheckEvent) =>
  "text" in event ? event.text : undefined;

// One final check: its answer for its commit, the reason, and what happened next.
export function FinalCheck({
  check,
  open,
  title,
  reports,
  seeReports,
  children,
}: {
  check: Check;
  open?: boolean;
  // What the bots of the task say that they checked, and what shows it.
  reports?: ShownReport[];
  seeReports?: () => void;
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
      <Asked check={check} {...{ reports, seeReports }} />
      {answer?.talk && <p>You asked for this answer in the conversation.</p>}
      <Decisions decisions={answer?.decisions} />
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
            // A message of Ducky that waits for a place is not there yet.
            event.kind !== "sent" ||
              event !== check.events.at(-1) ||
              !!data.assignments?.some((a) => a.requestId === event.requestId),
          )}
          {ownText(event) && <small>{ago(event.at)}</small>}
        </p>
      ))}
      {children}
    </details>
  );
}

// Every final check of a task, the latest first. What the owner wrote stays on screen until
// a check answers it.
export const FinalChecks = ({
  checks,
  ...shown
}: {
  checks: Check[];
  reports?: ShownReport[];
  seeReports?: () => void;
}) => (
  <div className="final-checks">
    {checks.toReversed().map((check, i, all) => (
      <FinalCheck
        key={check.requestId}
        check={check}
        {...shown}
        open={
          i === 0 ||
          (check.events.some(ownText) &&
            all.slice(0, i).every((c) => !c.answer))
        }
      />
    ))}
  </div>
);

// What the owner wrote for a question that is not on screen any more.
export function Unsent({
  about = "You wrote it for an earlier question.",
  drafts,
  remove,
}: {
  about?: string;
  drafts: Draft[];
  remove: (draft: Draft) => void;
}) {
  const copy = useCopy("Text copied");
  return drafts.map((draft) => (
    <section
      key={[draft.check, draft.events, draft.part].join(" ")}
      className="unsent"
      aria-label="Text that was not sent"
    >
      <h4>Text that was not sent</h4>
      <p>{about}</p>
      <p className="words">{draft.text}</p>
      <div className="flex flex-wrap gap-2">
        <button className="secondary" onClick={() => copy(draft.text)}>
          <Copy />
          Copy
        </button>
        <button className="secondary" onClick={() => remove(draft)}>
          <Trash2 />
          Remove
        </button>
      </div>
    </section>
  ));
}

// The field for a text of the owner. It starts with what is recommended.
export function OwnWords({
  label,
  recommended = "",
  note = "Recommended",
  most = reasonLimit,
  draft,
  write,
  help,
}: {
  label: string;
  recommended?: string;
  // What the text is, as long as the owner did not change it. Empty to say nothing.
  note?: string;
  // How long the text can be.
  most?: number;
  // Undefined as long as the field has what Ducky put there.
  draft?: string;
  write: (draft?: string) => void;
  // Who gets it. One text can be enough for several fields.
  help?: ReactNode;
}) {
  const id = useId();
  return (
    <>
      <label>
        {label}
        {note && recommended && draft === undefined && <small>{note}</small>}
        <textarea
          rows={3}
          value={draft ?? recommended}
          maxLength={most}
          aria-describedby={help ? id : undefined}
          onChange={({ target: { value } }) =>
            write(value === recommended ? undefined : value)
          }
        />
      </label>
      {help && (
        <small id={id} className="help">
          {help}
        </small>
      )}
    </>
  );
}

// What the owner can do with the answer of the last final check: its question, or a pull
// request that is ready.
export function FinalAnswer({
  run,
  source,
  change,
  draft,
  write,
  seeFinding,
  seeProof,
  changed,
}: {
  run: ShownRun;
  // The panel to return to.
  source?: Entry;
  change: ReturnType<typeof useWorkflowChange>;
  draft?: string;
  write: (draft?: string) => void;
  // Absent when no finding is on screen.
  seeFinding?: () => void;
  seeProof?: () => void;
  // It is not the last answer any more, and a merge would take the new commit.
  changed: boolean;
}) {
  const { act, off: busy } = change;
  const { data, pulls } = useDucky();
  const off = offIn(run.projectId, data);
  const stays = !!run.local?.stays;
  const recommended = recommendationOf(run);
  const sends = recommended?.do === "send" ? recommended : undefined;
  const message = sends?.message ?? "";
  // Not each time that the field gets a text or loses it.
  const [open] = useState(!!draft?.trim());
  const state = finalAnswer(run)!;
  const { id, pull } = run;
  const { requestId: check } = lastCheck(run)!;
  const words = (draft ?? message).trim();
  // A recommendation is not a text of the owner until they change it.
  const isMine = !!sends?.own || words !== message;
  const nameOf = (botId?: string) =>
    data.bots?.find((b) => b.id === botId)?.name;
  const author = nameOf(run.botId);
  const checker = nameOf(run.steps.find((s) => s.id === "final")?.by);
  const home = data.projects?.find((p) => p.id === run.projectId);
  const automatic =
    !stays && !run.byYou && !!home && mergesItself(home.sourceId, data);
  const pr = pulls.find((p) => p.url.toLowerCase() === pull?.url.toLowerCase());
  const asks = state.kind === "asks";
  const secret = !!run.local?.secrets && seeFinding;
  const main = !asks
    ? "merge"
    : secret
      ? "secret"
      : (recommended?.do ?? "send");
  const look = (name: string) => (main === name ? "primary" : "secondary");
  const buttons = {
    merge: stays ? (
      <DoneButton
        key="merge"
        run={run}
        change={change}
        main={main === "merge"}
      />
    ) : (
      pr &&
      !changed && (
        <MergeButton
          key="merge"
          pr={pr}
          source={source}
          main={main === "merge"}
        />
      )
    ),
    send: (
      <ActButton
        key="send"
        className={look("send")}
        disabled={!words}
        off={busy}
        onClick={() => act({ type: "reply", id, check, text: words })}
      >
        <Send />
        Send to the author
      </ActButton>
    ),
    check: (
      <ActButton
        key="check"
        className={look("check")}
        disabled={!!off}
        off={busy}
        onClick={() =>
          act({
            ...{ type: "recheck", id, check },
            text: (isMine && words) || undefined,
          })
        }
      >
        <RotateCcw />
        New final check
      </ActButton>
    ),
  };
  const field = (
    <OwnWords
      label={asks ? "Your answer" : "What must change, or what to check"}
      recommended={message}
      note={sends?.own ? "This is your last text" : undefined}
      draft={draft}
      write={write}
      help={
        <>
          <b>Send to the author</b> gives it to {author ?? targets.author}.{" "}
          <b>New final check</b>{" "}
          {isMine || !message
            ? `gives it to ${checker ?? targets.check}.`
            : "does not use it, unless you change it."}
        </>
      }
    />
  );
  const after = (
    <>
      <p>
        A new final check follows what you send to the author. When you ask only
        for a new final check, it looks at all the work again, and the author
        gets nothing.
      </p>
      {automatic && <p>If the next answer is Merge, Ducky merges it.</p>}
      <Reason projectId={run.projectId}>{off}</Reason>
    </>
  );
  const proof = <ProofResult proof={run.proof} see={seeProof} />;
  if (!asks)
    return (
      <>
        {pr && <MergeNote pr={pr} />}
        {stays && <FinishedWork run={run} />}
        {proof}
        <div className="now-buttons">
          {buttons.merge}
          {stays && <TakeWork run={run} />}
        </div>
        <FirstScreenshots url={imagesKey(run)} />
        <details className="more" open={open}>
          <summary>Ask for a change, or for a new check</summary>
          {field}
          {after}
          <div className="now-buttons">
            {buttons.send}
            {buttons.check}
          </div>
        </details>
      </>
    );
  const order = (
    main === "merge"
      ? ["merge", "send", "check"]
      : main === "check"
        ? ["check", "send", "merge"]
        : ["send", "check", "merge"]
  ) as (keyof typeof buttons)[];
  return (
    <>
      {state.because && <Because reason={state.because} />}
      {recommended?.do === "merge" && (
        <p>
          The Chief of Staff recommends to{" "}
          {stays ? "take it as it is" : "merge it"}.
        </p>
      )}
      {recommended?.do === "check" && (
        <p>
          Nobody checked the work as it is now. Ducky recommends a new final
          check.
        </p>
      )}
      <details className="more">
        <summary>Its reason, and what each button does</summary>
        {state.question && <p>{state.reason}</p>}
        {after}
      </details>
      {field}
      {pr && <MergeNote pr={pr} />}
      {stays && <FinishedWork run={run} />}
      {proof}
      <div className="now-buttons">
        {secret && (
          <button className="primary" onClick={secret}>
            See the finding
          </button>
        )}
        {/* A secret in the review stops a merge. */}
        {order
          .filter((name) => name !== "merge" || stays || !secret)
          .map((name) => buttons[name])}
        {stays && <TakeWork run={run} />}
      </div>
    </>
  );
}
