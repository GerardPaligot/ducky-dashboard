import { useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { toReadLine } from "../../shared/finding-kinds.ts";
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
import { counted } from "../../shared/state/stage-line.ts";
import { ago } from "../../shared/state/work.ts";
import { type useWorkflowChange } from "../lib/workflows.ts";
import { Improvements } from "./Improvements.tsx";
import { Kind, PartOf, Proof } from "./Proof.tsx";
import { StepBot } from "./Steps.tsx";
import { Status, ActButton } from "./ui.tsx";

type Change = ReturnType<typeof useWorkflowChange>;

type Local = ShownRun & { local: ShownLocal };

const fewFindings = 10;

// Whether it is in the list of the improvements to read, until the author answers it.
const isToRead = ({ answer, toRead }: LocalFinding) => !!toRead && !answer;

const placeOf = ({ file, line }: LocalFinding) =>
  file && file + (line ? ":" + line : "");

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
      read("findings", taskReview, {
        values: { id },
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
  const { fixed, found, open, refused, toRead } = countFindings(findings);
  const parts = [
    fixed && `${fixed} fixed`,
    refused && `${refused} not fixed`,
    open && `${open} without an answer`,
    toRead && toReadLine(toRead),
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
  const others = findings.filter((f) => !isToRead(f));
  const sorted = [
    ...others.filter(isOpen),
    ...others.filter((f) => !isOpen(f)),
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
      <Improvements
        run={run}
        list={findings.filter(isToRead).map((f) => ({
          ...{ id: f.id, by: f.botId, text: f.text, place: placeOf(f) },
          part: f.part,
          sent: !!f.askedAt,
        }))}
      />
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
  change: { act, off },
}: {
  finding: LocalFinding;
  runId: string;
  change: Change;
}) {
  const { answer, botId, id, kind, part, proof, secret, text, type } = finding;
  const { replacedAt } = finding;
  const { tone, label } = stateOf(finding);
  const place = placeOf(finding);
  return (
    <li tabIndex={-1}>
      <div className="finding-head">
        <span className="finding-bot">
          <StepBot by={botId} />
        </span>
        <Kind kind={kind} />
        <PartOf part={part} />
        <code>{type}</code>
        <Status tone={tone}>{label}</Status>
      </div>
      {place && <code className="finding-place">{place}</code>}
      {text && <p>{text}</p>}
      {text && <Proof {...{ kind, proof, secret }} />}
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
            <ActButton
              className="secondary"
              aria-label={
                "I replaced the secret" + (place ? ` in ${place}` : "")
              }
              off={off}
              onClick={() => act({ type: "replaced", id: runId, finding: id })}
            >
              <KeyRound />I replaced the secret
            </ActButton>
          </>
        ))}
    </li>
  );
}
