import { findingDays } from "../../shared/local.ts";
import { fixedCriteria } from "../../shared/final.ts";
import { proofRows, type ProofRow } from "../../shared/proofs.ts";
import {
  type CriterionProof,
  type CriterionState,
  type OwnProof,
  type ProofCounts,
  type ProofWay,
} from "../../shared/schema/proofs.ts";
import { type LocalReport } from "../../shared/schema/reports.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { olderProof as older } from "../../shared/state/merging.ts";
import { proofResult } from "../../shared/state/stage-line-proof.ts";
import { ways } from "./Proof.tsx";
import { ReadingReports, useReports } from "./Reports.tsx";
import { ProofImages } from "./Screenshots.tsx";
import { StepBot } from "./Steps.tsx";
import { Status } from "./ui.tsx";

const states: Record<CriterionState, { label: string; tone: string }> = {
  works: { label: "Works", tone: "passed" },
  "does not work": { label: "Does not work", tone: "failed" },
  "not checked": { label: "Not checked", tone: "waiting" },
};

// How many criteria are proven, where the owner decides. It never holds back a button.
export const ProofResult = ({
  proof,
  see,
}: {
  proof?: ProofCounts;
  // Goes to the list.
  see?: () => void;
}) => {
  if (!proof) return null;
  const { result, tone } = proofResult(proof);
  return (
    <p className="proof-result">
      <span>Success criteria</span> <span className={tone}>{result}</span>{" "}
      {see && (
        <button className="inline-action" onClick={see}>
          See the proof
        </button>
      )}
    </p>
  );
};

// The same in the confirmation of a merge. `head` is the commit that it merges.
export const ProofBeforeMerge = ({
  head,
  proof,
}: {
  head: string;
  proof: ProofCounts;
}) => {
  const { result, tone } = proofResult(proof);
  return (
    <div className="line">
      <span>Success criteria</span>
      <span>
        <span className={tone}>{result}</span>
        {proof.commit && proof.commit !== head && (
          <span className="waiting block text-xs">{older}</span>
        )}
      </span>
    </div>
  );
};

// Each success criterion of a task with its proof, the problems first. Agents wrote the texts,
// so they are never more than text.
export function ProofList({
  run,
  last,
}: {
  run: ShownRun;
  // The last commit of the work, if the page knows it.
  last?: string;
}) {
  const reading = useReports(run);
  const { data } = reading;
  const { rows } = proofRows({
    reports: data?.reports ?? [],
    last: data?.proof,
    fixed: fixedCriteria(run),
  });
  return (
    <>
      <ReadingReports {...reading} />
      {data && !rows.length && <p>No bot gave a proof yet.</p>}
      {data && (
        <ul className="reports proof-list" aria-label="Success criteria">
          {rows.map((row) => (
            <Row
              key={row.number}
              {...{ row, run, last }}
              report={data.reports.find((r) => r.id === row.from)}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function Row({
  last,
  report,
  row: { about, alone, by, commit, number, proof, state, why },
  run,
}: {
  row: ProofRow;
  run: ShownRun;
  // The one with its proof.
  report?: LocalReport;
  last?: string;
}) {
  const { label, tone } = states[state];
  const isGone = !about || (!!report && !proof);
  const facts = [
    last && commit && commit !== last && older,
    alone && "Nobody else checked it",
    proof?.kind === "code" && "Read in the code",
  ].filter(Boolean);
  return (
    <li>
      <details>
        <summary className="report-head">
          <span className="proof-about">{about ?? `Criterion ${number}`}</span>
          <Status tone={tone}>{label}</Status>
          {(by || commit || proof) && (
            <small>
              {proof?.kind === "ci" ? (
                `CI: ${proof.check}`
              ) : by?.botId ? (
                <StepBot by={by.botId} use={by.profile} />
              ) : by?.profile === "final-checker" ? (
                "The final check"
              ) : (
                by && "An agent without a bot"
              )}
              {commit && (
                <>
                  {" "}
                  <code title={commit}>{commit.slice(0, 7)}</code>
                </>
              )}
              {facts.map((fact) => " · " + fact)}
            </small>
          )}
        </summary>
        {why && <p>{why}</p>}
        {proof && <Facts proof={proof} report={report} />}
        {proof?.kind === "screen" && report && (
          <ProofImages
            {...{ run, from: report.id }}
            titles={proof.images}
            video={!!proof.video}
          />
        )}
        {isGone && (
          <p>
            Ducky removes the texts {findingDays} days after the end of a task.
          </p>
        )}
        {!why && !proof && !isGone && <p>Nobody gave a proof of it.</p>}
      </details>
    </li>
  );
}

const inUnit = (value: number, unit: string) =>
  `${value.toLocaleString("en")} ${unit}`;

type Range = Extract<CriterionProof, { kind: "speed" }>["before"];

const between = ({ max, middle, min }: Range, unit: string) =>
  `${inUnit(middle, unit)} (${min.toLocaleString("en")} to ${max.toLocaleString("en")})`;

// What each kind of proof has, in the order to read it.
function factsOf(
  proof: CriterionProof | OwnProof,
  report?: LocalReport,
): [name: string, text: string | undefined][] {
  const tried = (way: ProofWay, how: string): [string, string] => [
    ways[way],
    how,
  ];
  switch (proof.kind) {
    case "bug":
      return [
        tried(proof.way, proof.how),
        ["Before the change", proof.before],
        ["Not seen before the change", proof.notSeenBefore],
        ["After the change", proof.result],
      ];
    case "speed":
      return [
        tried(proof.way, proof.how),
        ["Before the change", between(proof.before, proof.unit)],
        ["After the change", between(proof.after, proof.unit)],
        ["Measured", counted(proof.runs, "time")],
        ["Result", proof.result],
      ];
    case "data":
      return [
        tried(proof.way, proof.how),
        ["Before the change", inUnit(proof.before, proof.unit)],
        ["After the change", inUnit(proof.after, proof.unit)],
        ["Errors", proof.errors.toLocaleString("en")],
        ["Result", proof.result],
      ];
    case "goal": {
      const goal = report?.goals?.find((g) => g.goal === proof.goal);
      const { after, before, unit = "" } = goal ?? {};
      return [
        ["Goal", proof.goal],
        [
          "Before the change",
          before != null ? inUnit(before, unit) : undefined,
        ],
        ["After the change", after != null ? inUnit(after, unit) : undefined],
      ];
    }
    case "code":
      return [
        [ways.code, proof.how],
        ["Result", proof.result],
      ];
    case "ci":
      return [
        ["Check of CI", proof.check],
        ["How", proof.how],
      ];
    default:
      return [tried(proof.way, proof.how), ["Result", proof.result]];
  }
}

const Facts = ({
  proof,
  report,
}: {
  proof: CriterionProof | OwnProof;
  report?: LocalReport;
}) => (
  <dl>
    {factsOf(proof, report).map(
      ([name, text]) =>
        text !== undefined && (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{text}</dd>
          </div>
        ),
    )}
  </dl>
);
