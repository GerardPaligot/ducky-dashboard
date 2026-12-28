import { useState } from "react";
import {
  enoughPulls,
  isEnough,
  notEnough,
  projectResults,
  type ProjectResults as Period,
} from "../../shared/results.ts";
import { type Results } from "../../shared/schema/results.ts";
import { counted, dayText, timeText } from "../lib/results.ts";
import { ResultState } from "./Results.tsx";
import { useResults } from "./useResults.ts";

const days = 30;

const middle = ({ pulls }: Period, time?: number) =>
  pulls ? timeText(time) : "None yet";

const lines: [string, (period: Period) => string][] = [
  ["Median time from the start to the merge", (p) => middle(p, p.toMerge)],
  ["Median time that waited for you", (p) => middle(p, p.forYou)],
  [
    "Tasks merged without a return",
    (p) => (p.pulls ? `${p.straight} of ${p.pulls}` : "None yet"),
  ],
  ["Problems found after a merge", (p) => String(p.problems)],
];

function Numbers({ projectId }: { projectId: string }) {
  const { data, error, refetch } = useResults(projectId);
  return (
    <>
      {data && <Table results={data} projectId={projectId} />}
      {(!data || error) && (
        <ResultState error={error} retry={() => void refetch()} />
      )}
    </>
  );
}

function Table({
  results,
  projectId,
}: {
  results: Results;
  projectId: string;
}) {
  const { now, before } = projectResults(results, projectId, days);
  const compared =
    before && isEnough(now.pulls) && isEnough(before.pulls)
      ? before
      : undefined;
  return (
    <>
      <table>
        <thead>
          <tr>
            <td />
            <th scope="col">Last {days} days</th>
            {compared && <th scope="col">{days} days before</th>}
          </tr>
        </thead>
        <tbody>
          {lines.map(([name, textOf]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{textOf(now)}</td>
              {compared && <td>{textOf(compared)}</td>}
            </tr>
          ))}
          <tr>
            <th scope="row">Merged pull requests behind these numbers</th>
            <td>{now.pulls}</td>
            {compared && <td>{compared.pulls}</td>}
          </tr>
        </tbody>
      </table>
      {!compared && (
        <p>
          <b className="waiting">{notEnough}</b>{" "}
          {!isEnough(now.pulls)
            ? `A comparison needs ${enoughPulls} merged pull requests in these ${days} days.`
            : before
              ? `The ${days} days before have only ${counted(before.pulls, "merged pull request")}, and a comparison needs ${enoughPulls}.`
              : `Ducky counts since ${dayText(results.since)}, so it does not know all of the ${days} days before.`}
        </p>
      )}
      <p className="muted">
        A return is a change that you asked for, or work that the final check
        sent back.
      </p>
    </>
  );
}

// How the work of a project goes. Closed, it reads nothing.
export function ProjectResults({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="project-results" aria-label="How the work goes">
      <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>
          <h2>How the work goes</h2>
        </summary>
        {open && (
          <div className="panel">
            <Numbers projectId={projectId} />
          </div>
        )}
      </details>
    </section>
  );
}
