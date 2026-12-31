import { ArrowUpRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  authorOf,
  enoughPulls,
  fateNames,
  outcomeOf,
  importanceNames,
  isEnough,
  notEnough,
  stepsById,
  unjudged,
  type ResultDays,
} from "../../shared/results.ts";
import {
  type ResultFinding,
  type Results,
} from "../../shared/schema/results.ts";
import { dayText, fixText } from "../lib/results.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { CostBot, CostState } from "./TaskCosts.tsx";

export const ResultState = (props: {
  error: Error | null;
  retry: () => void;
}) => <CostState {...props} what="results" />;

export const Periods = <Days extends ResultDays>({
  days,
  choose,
  periods,
}: {
  days: Days;
  choose: (days: Days) => void;
  periods: readonly Days[];
}) => (
  <span className="scope" role="group" aria-label="Period">
    {periods.map((period) => (
      <button
        key={period ?? "all"}
        aria-pressed={period === days}
        onClick={() => choose(period)}
      >
        {period ? `Last ${period} days` : "Everything"}
      </button>
    ))}
  </span>
);

// How many pull requests are behind some numbers, and whether that is enough.
export const Behind = ({ pulls, what }: { pulls: number; what: string }) => (
  <p className="behind">
    {counted(pulls, what)}
    {!isEnough(pulls) && (
      <>
        {" "}
        · <b className="waiting">{notEnough}</b>
        <small>
          Do not compare these numbers with others before {enoughPulls} pull
          requests.
        </small>
      </>
    )}
  </p>
);

export const PullLink = ({ url, number }: { url: string; number: number }) => (
  <a className="result-link" href={url} target="_blank" rel="noreferrer">
    #{number}
    <ArrowUpRight />
  </a>
);

// Who wrote a finding. No bot started some agents, which is not the same as unknown.
export function Author({
  finding,
  results,
}: {
  finding: ResultFinding;
  results: Results;
}) {
  const steps = stepsById(results);
  return finding.stepId && steps.has(finding.stepId) ? (
    <CostBot botId={authorOf(finding, steps)} />
  ) : (
    "Unknown bot"
  );
}

const page = 20;

// The findings behind a number. Ducky does not have their text.
export function FindingList({
  findings,
  results,
  name,
}: {
  findings: ResultFinding[];
  results: Results;
  name: string;
}) {
  const [most, setMost] = useState(page);
  const sorted = [...findings].sort((a, b) => (a.at < b.at ? 1 : -1));
  const fixed = (finding: ResultFinding) => fixText(finding, results.findings);
  return (
    <div className="finding-list">
      <ul aria-label={name}>
        {sorted.slice(0, most).map((f) => (
          <li key={f.pull + f.id}>
            <PullLink url={f.url} number={f.pull} />
            <span>
              {f.importance ? importanceNames[f.importance] : unjudged} ·{" "}
              {fateNames[outcomeOf(f)]}
              <small>
                {[dayText(f.at), fixed(f)].filter(Boolean).join(" · ")}
              </small>
            </span>
          </li>
        ))}
      </ul>
      {sorted.length > most && (
        <button className="textbtn" onClick={() => setMost(most + page)}>
          Show {Math.min(page, sorted.length - most)} more
        </button>
      )}
    </div>
  );
}

// A number that opens its findings.
export const FindingCount = ({
  count,
  name,
  open,
  toggle,
}: {
  count: number;
  name: string;
  open: boolean;
  toggle: () => void;
}) =>
  count ? (
    <button
      className="finding-count"
      aria-expanded={open}
      aria-label={`${count}, ${name}`}
      onClick={toggle}
    >
      {count}
    </button>
  ) : (
    <>0</>
  );

export const Fact = ({
  name,
  note,
  more,
  children,
}: {
  name: string;
  note?: ReactNode;
  // What the number opens.
  more?: ReactNode;
  children: ReactNode;
}) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
    {note && <dd className="fact-note">{note}</dd>}
    {more && <dd className="fact-more">{more}</dd>}
  </div>
);
