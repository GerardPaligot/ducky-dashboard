import { useState, type ReactNode } from "react";
import { broughtIn } from "../../shared/results.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  fate,
  type Fate,
  type ResultFinding,
  type Results,
} from "../../shared/schema/results.ts";
import { dayText } from "../lib/results.ts";
import { FindingCount, FindingList, ResultState } from "./Results.tsx";
import { CostBot } from "./TaskCosts.tsx";
import { useResults } from "./useResults.ts";

const days = 30 as const;

const names: Record<Fate, string> = {
  fixed: "Fixed",
  refused: "Refused",
  open: "Still open",
  closed: "Closed, no answer",
  unknown: "Not known",
};

// Most projects have none of these.
const rare: Fate[] = ["closed", "unknown"];

type Row = {
  id: string;
  name: ReactNode;
  note?: string;
  // Absent when nobody knows them.
  pulls?: number;
  comments: ResultFinding[];
  fates: Record<Fate, ResultFinding[]>;
};

function Table({ results }: { results: Results }) {
  // The row and the column whose comments are on screen.
  const [open, setOpen] = useState<{ row: string; column: string }>();
  const { reviewers, unknown } = broughtIn(results, { days });
  const since =
    Date.parse(results.since) > Date.now() - days * 24 * 60 * 60_000 &&
    `Ducky counts since ${dayText(results.since)}.`;
  const rows: Row[] = [
    ...reviewers.map(({ botId, comments, fates, pulls }) => ({
      ...{ id: botId, name: <CostBot botId={botId} /> },
      ...{ comments, fates, pulls: pulls.length },
    })),
    ...(unknown.comments.length
      ? [
          {
            ...{ id: "", name: "Unknown bot", ...unknown },
            note: "Ducky cannot link them to a reviewer",
          },
        ]
      : []),
  ];
  if (!rows.length)
    return (
      <p className="empty">
        No review in the last {days} days. {since}
      </p>
    );
  const columns: [string, (row: Row) => ResultFinding[]][] = [
    ["Comments", (row) => row.comments],
    ...fate.options
      .filter(
        (id) => !rare.includes(id) || rows.some((r) => r.fates[id].length),
      )
      .map((id): (typeof columns)[number] => [
        names[id],
        (row) => row.fates[id],
      ]),
  ];
  const row = rows.find((r) => r.id === open?.row);
  const column = columns.find(([name]) => name === open?.column);
  const shown = row && column && column[1](row);
  return (
    <>
      {/* It is wider than a phone, so the arrow keys must be able to move it. */}
      <div
        className="panel reviewers brought"
        role="region"
        aria-label="Comments of each reviewer"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Reviewer</th>
              <th scope="col">Pull requests</th>
              {columns.map(([name]) => (
                <th scope="col" key={name}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { id, name, note, pulls } = row;
              return (
                <tr key={id}>
                  <th scope="row">
                    {name}
                    {note && <small>{note}</small>}
                  </th>
                  <td>{pulls ?? "–"}</td>
                  {columns.map(([column, of]) => {
                    const isOpen = open?.row === id && open.column === column;
                    return (
                      <td key={column}>
                        <FindingCount
                          count={of(row).length}
                          name={column}
                          open={isOpen}
                          toggle={() =>
                            setOpen(isOpen ? undefined : { row: id, column })
                          }
                        />
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!!shown?.length && (
        <div className="panel shown-findings">
          <h3>
            {row!.name} · {column![0]}
          </h3>
          <FindingList
            key={row!.id + column![0]}
            name={column![0]}
            findings={shown}
            results={results}
          />
        </div>
      )}
      <p className="muted">
        “Comments” is the sum of the columns after it. A reviewer with few
        comments is not always useless, because the code can be good. {since}
      </p>
    </>
  );
}

// What each reviewer of a project brought in the last days. A project without bots can still
// have results.
export function Brought({
  project,
  hasBots,
}: {
  project: DuckyProject;
  hasBots: boolean;
}) {
  const { data, error, refetch } = useResults(project.id, { days });
  if (!hasBots && !data?.steps.length && !data?.findings.length) return null;
  return (
    <section aria-label="What the reviewers bring">
      <h2>What the reviewers bring</h2>
      <p className="muted">
        The last {days} days. A comment is fixed or refused when the answer in
        its thread says so.
      </p>
      {data && <Table results={data} />}
      {(!data || error) && (
        <ResultState error={error} retry={() => void refetch()} />
      )}
    </section>
  );
}
