import { useQuery } from "@tanstack/react-query";
import { findingDays } from "../../shared/local.ts";
import { partNames } from "../../shared/parts.ts";
import { reportLabel } from "../../shared/reports.ts";
import { taskReview, type TaskReview } from "../../shared/schema/local.ts";
import {
  type Followed,
  type LocalReport,
  type ShownReport,
} from "../../shared/schema/reports.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { read } from "../lib/connection.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { Kind, PartOf, Proof } from "./Proof.tsx";
import { StepBot } from "./Steps.tsx";
import { Status } from "./ui.tsx";

const tones: Record<ShownReport["state"], string> = {
  ...{ checked: "passed", partly: "waiting", unchecked: "waiting" },
  missing: "idle",
};

// A bug that no test caught is something to look at, also when everything was checked.
export const reportTone = ({
  state,
  tests,
}: Pick<ShownReport, "state" | "tests">) =>
  tests && tests.caught < tests.of ? "waiting" : tones[state];

const sourceOf = ({ from, kind }: Followed) =>
  kind === "instructions"
    ? `Instructions of ${from === "project" ? "the project" : "this computer"}`
    : `Skill of ${from === "project" ? "the project" : "this computer"}`;

// The reports of a task with their texts.
export const useReports = ({ checks, id, proof, reports = [] }: ShownRun) =>
  useQuery<TaskReview>({
    // The snapshot has only the states, which say when there is something new to read.
    queryKey: [
      ...["task-reports", id, reports, proof],
      checks?.findLast((c) => c.answer)?.answer!.at,
    ],
    placeholderData: (old) => old,
    // Keep nothing once the panel is closed.
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      read("findings", taskReview, {
        values: { id },
        signal,
        failure: "Ducky could not read the reports.",
      }),
  });

// How the reading of the texts goes, until they are there.
export const ReadingReports = ({
  data,
  error,
  isFetching,
  refetch,
}: ReturnType<typeof useReports>) => (
  <>
    {error && (
      <p role="alert" className="failed">
        {error.message}{" "}
        <button className="inline-action" onClick={() => void refetch()}>
          Retry
        </button>
      </p>
    )}
    {!data && isFetching && <p role="status">Reading the reports…</p>}
  </>
);

// What each bot of a task says that it checked. An agent wrote each text, so it is never
// more than text.
export function Reports({
  run,
  last,
  seeProof,
}: {
  run: ShownRun;
  // The last commit of the work, if the page knows it.
  last?: string;
  // Goes to the list of the success criteria.
  seeProof?: () => void;
}) {
  const { reports = [] } = run;
  const reading = useReports(run);
  return (
    <>
      <ReadingReports {...reading} />
      <ul className="reports" aria-label="Reports">
        {reports.map((shown) => (
          <Report
            key={shown.id}
            shown={shown}
            report={reading.data?.reports.find((r) => r.id === shown.id)}
            {...{ last, seeProof }}
          />
        ))}
      </ul>
    </>
  );
}

function Report({
  shown: { by, commit, findings, state, tests, use },
  report,
  last,
  seeProof,
}: {
  shown: ShownReport;
  report?: LocalReport;
  last?: string;
  seeProof?: () => void;
}) {
  const facts = [
    commit &&
      last &&
      (commit === last ? "About the last commit" : "About an older commit"),
    findings !== undefined &&
      (findings ? counted(findings, "finding") : "No finding"),
  ].filter(Boolean);
  const head = (
    <>
      <span className="report-bot">
        <StepBot by={by} use={use} />
      </span>
      <Status tone={reportTone({ state, tests })}>
        {reportLabel({ state, tests })}
      </Status>
      {facts.length > 0 && <small>{facts.join(" · ")}</small>}
    </>
  );
  if (!report) return <li className="report-head">{head}</li>;
  const { bugs, checked, criteria, notChecked, parts, said, told } = report;
  const { followed, notFollowed } = report;
  return (
    <li>
      <details>
        <summary className="report-head">{head}</summary>
        <p>
          <small>
            Commit{" "}
            <code title={report.commit}>{report.commit.slice(0, 7)}</code>
          </small>
        </p>
        {followed && (
          <>
            <h5>Instructions and skills</h5>
            {followed.length ? (
              <ul>
                {followed.map((one, i) => (
                  <li key={i}>
                    {one.name}
                    <small>{sourceOf(one)}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">It found no instructions and no skill.</p>
            )}
          </>
        )}
        {!!notFollowed?.length && (
          <>
            <h5>Rules not followed</h5>
            <ul>
              {notFollowed.map(({ rule, why }, i) => (
                <li key={i}>
                  {rule}
                  <small>{why}</small>
                </li>
              ))}
            </ul>
          </>
        )}
        {!checked && (
          <p>
            Ducky removes the texts {findingDays} days after the end of a task.
          </p>
        )}
        {!!(criteria ?? told)?.length && seeProof && (
          <button className="inline-action" onClick={seeProof}>
            See the proof
          </button>
        )}
        {!!bugs?.length && (
          <>
            <h5>Bugs added to a copy of the change</h5>
            <ul>
              {bugs.map(({ about, caughtBy }, i) => (
                <li key={i}>
                  {about}: <b>{caughtBy ? "caught" : "not caught"}</b>
                  <small>{caughtBy ?? "No test failed"}</small>
                </li>
              ))}
            </ul>
          </>
        )}
        {!!parts?.length && (
          <>
            <h5>Parts</h5>
            <ul>
              {parts.map(({ checked, leftOut, part }) => (
                <li key={part}>
                  <b>{partNames[part]}</b>: {checked}
                  {leftOut > 0 && (
                    <small>
                      {leftOut} more left out, over the limit of this part.
                    </small>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {!!said?.length && (
          <>
            <h5>Findings</h5>
            <ul>
              {said.map(({ about, kind, number, part, proof, secret }) => (
                <li key={number}>
                  <Kind kind={kind} /> <PartOf part={part} /> {about}
                  <Proof {...{ kind, proof, secret }} />
                </li>
              ))}
            </ul>
          </>
        )}
        {!!checked?.length && (
          <>
            <h5>Checked</h5>
            <ul>
              {checked.map(({ how, result, what }, i) => (
                <li key={i}>
                  {what}: <b>{result}</b>
                  <small>{how}</small>
                </li>
              ))}
            </ul>
          </>
        )}
        {!!notChecked?.length && (
          <>
            <h5>Not checked</h5>
            <ul>
              {notChecked.map(({ what, why }, i) => (
                <li key={i}>
                  {what}
                  <small>{why}</small>
                </li>
              ))}
            </ul>
          </>
        )}
      </details>
    </li>
  );
}
