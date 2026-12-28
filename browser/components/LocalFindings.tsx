import { useQuery } from "@tanstack/react-query";
import { KeyRound, RotateCcw, Send } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { countFindings, findingDays } from "../../shared/local.ts";
import {
  taskReview,
  type LocalFinding,
  type LocalReview,
  type ShownLocal,
  type TaskReview,
} from "../../shared/schema/local.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { read } from "../lib/connection.ts";
import { counted } from "../lib/results.ts";
import { ago } from "../lib/work.ts";
import { type useWorkflowChange } from "../lib/workflows.ts";
import { StepBot } from "./TaskWorkflow.tsx";
import { Status } from "./ui.tsx";

type Change = ReturnType<typeof useWorkflowChange>;

type Local = ShownRun & { local: ShownLocal };

const fewFindings = 10;

const isOpen = ({ answer, replacedAt, secret }: LocalFinding) =>
  !answer || (!!secret && !replacedAt);

// What the bots found in Ducky, and what became of each finding.
export function LocalFindings({ run, change }: { run: Local; change: Change }) {
  const { id, local, state, steps } = run;
  const section = useRef<HTMLElement>(null);
  const { data, error, isFetching, refetch } = useQuery<TaskReview>({
    // The snapshot has only the counts, which say when there is something new to read.
    queryKey: [
      "task-review",
      id,
      local,
      state.kind,
      steps.map((s) => s.review),
    ],
    placeholderData: (old) => old,
    // Keep nothing once the panel is closed.
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      read(`/api/workflows/${id}/findings`, taskReview, {
        signal,
        failure: "Ducky could not read the findings.",
      }),
  });
  return (
    <section
      ref={section}
      tabIndex={-1}
      className="local-findings"
      aria-label="Findings in Ducky"
    >
      <h4>Findings</h4>
      {error && (
        <p role="alert" className="failed">
          {error.message}{" "}
          <button
            className="inline-action"
            onClick={() => {
              // This button goes away while Ducky reads.
              section.current?.focus();
              void refetch();
            }}
          >
            Retry
          </button>
        </p>
      )}
      {!data && isFetching && <p role="status">Reading the findings…</p>}
      {data && <Found {...{ ...data, run, change }} />}
    </section>
  );
}

function summaryOf(findings: LocalFinding[]) {
  const { fixed, found, open, refused } = countFindings(findings);
  const parts = [
    fixed && `${fixed} fixed`,
    refused && `${refused} not fixed`,
    open && `${open} without an answer`,
  ].filter(Boolean);
  return `${counted(found, "finding")}: ${parts.join(", ")}.`;
}

function Found({
  findings,
  reviews,
  run,
  change,
}: {
  findings: LocalFinding[];
  reviews: LocalReview[];
  run: Local;
  change: Change;
}) {
  const [all, setAll] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // The button goes away, and the dialog would take its focus.
  useLayoutEffect(() => {
    if (all) (list.current?.children[fewFindings] as HTMLElement)?.focus();
  }, [all]);
  // Those that wait for an answer or for the owner come first.
  const sorted = [
    ...findings.filter(isOpen),
    ...findings.filter((f) => !isOpen(f)),
  ];
  const more = all ? 0 : sorted.length - fewFindings;
  const { state } = run;
  const reviewing = state.kind === "waiting" && state.step === "review";
  const removed = findings.some((f) => f.text === undefined);
  return (
    <>
      <p>
        {findings.length
          ? summaryOf(findings)
          : reviews.length
            ? reviewing
              ? "Nothing found yet."
              : "The bots found nothing."
            : "No bot has sent its review yet."}
      </p>
      {removed && (
        <p>
          Ducky removes the texts {findingDays} days after the end of a task.
        </p>
      )}
      {reviews.map(
        ({ botId, id, note }) =>
          note && (
            <div key={id} className="review-note">
              <small>
                <StepBot by={botId} /> could not check everything
              </small>
              <p>{note}</p>
            </div>
          ),
      )}
      {sorted.length > 0 && (
        <ul ref={list} aria-label="Findings">
          {sorted.slice(0, more > 0 ? fewFindings : undefined).map((f) => (
            <Finding key={f.id} finding={f} runId={run.id} change={change} />
          ))}
        </ul>
      )}
      {more > 0 && (
        <button className="textbtn" onClick={() => setAll(true)}>
          Show {more} more
        </button>
      )}
    </>
  );
}

function stateOf({ answer, replacedAt, secret }: LocalFinding) {
  if (!answer || (secret && !replacedAt))
    return { tone: "waiting", label: "Open" };
  return answer.kind === "fixed"
    ? { tone: "passed", label: "Fixed" }
    : { tone: "idle", label: "Not fixed" };
}

// An agent wrote each text, so it is never more than text.
function Finding({
  finding,
  runId,
  change: { act, busy },
}: {
  finding: LocalFinding;
  runId: string;
  change: Change;
}) {
  const { answer, botId, file, id, line, replacedAt, secret, text, type } =
    finding;
  const { tone, label } = stateOf(finding);
  const place = file && file + (line ? ":" + line : "");
  return (
    <li tabIndex={-1}>
      <div className="finding-head">
        <span className="finding-bot">
          <StepBot by={botId} />
        </span>
        <code>{type}</code>
        <Status tone={tone}>{label}</Status>
      </div>
      {place && <code className="finding-place">{place}</code>}
      {text && <p>{text}</p>}
      {answer?.kind === "fixed" && (
        <small>
          Fixed in{" "}
          <code title={answer.commit}>{answer.commit.slice(0, 7)}</code>
        </small>
      )}
      {answer?.kind === "refused" && answer.reason && (
        <p className="finding-reason">
          <small>Why it was not fixed</small>
          {answer.reason}
        </p>
      )}
      {secret &&
        (replacedAt ? (
          <small>
            You replaced the secret{" "}
            {ago(replacedAt).replace(/^now$/, "just now")}.
          </small>
        ) : (
          <>
            <p className="waiting">
              This finding is about a secret in a commit. It stays open after
              the fix, until you replace the secret where it is used.
            </p>
            <button
              className="secondary"
              aria-label={
                "I replaced the secret" + (place ? ` in ${place}` : "")
              }
              disabled={busy}
              onClick={() => act({ type: "replaced", id: runId, finding: id })}
            >
              <KeyRound />I replaced the secret
            </button>
          </>
        ))}
    </li>
  );
}

// The open pull request misses commits of the work, which a rebase or a squash also does.
export function OtherCommits({ run, change }: { run: Local; change: Change }) {
  const { id, state } = run;
  const head = state.kind === "waiting" ? state.head : undefined;
  if (!head) return null;
  return (
    <div className="unanswered">
      <div className="run-actions">
        <button
          className="secondary"
          disabled={change.busy}
          onClick={() => change.act({ type: "anyway", id, head })}
        >
          <Send />
          Go on with this pull request
        </button>
      </div>
      <small>
        Choose this only if the pull request has all the work, as after a rebase
        or a squash.
      </small>
    </div>
  );
}

// Who fixes the findings ended without an answer to all of them, or nobody can fix them.
// The state of the workflow says which.
export function Unanswered({ run, change }: { run: Local; change: Change }) {
  const { id, local, pull, steps } = run;
  const { act, busy } = change;
  const send = local.sends.at(-1);
  if (!local.unanswered) return null;
  const secret = local.secrets > 0;
  const byYou = steps.some((s) => s.id === "open" && s.by === "you");
  return (
    <div className="unanswered">
      <div className="run-actions">
        {send && (
          <button
            className="secondary"
            disabled={busy}
            onClick={() => act({ type: "resend", id, send })}
          >
            <RotateCcw />
            Send again
          </button>
        )}
        <button
          className="secondary"
          disabled={busy || secret}
          onClick={() => act({ type: "anyway", id, send })}
        >
          <Send />
          {pull ? "Go on anyway" : "Open the pull request anyway"}
        </button>
      </div>
      <small>
        {secret
          ? "Replace the secret first. The history of the pull request would show it."
          : pull
            ? "The findings without an answer stay in this list."
            : byYou
              ? "You then choose Open PR on its agent."
              : "Ducky then asks its agent to push the work and to open the pull request."}
      </small>
    </div>
  );
}
