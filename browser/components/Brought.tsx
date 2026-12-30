import { useState, type ReactNode } from "react";
import { partNames } from "../../shared/parts.ts";
import { leftOutIn, type LeftOut } from "../../shared/results-left-out.ts";
import { byPart } from "../../shared/results-parts.ts";
import {
  broughtIn,
  fatesOf,
  outcomes,
  reviewersIn,
  type Outcome,
  type ProjectDays,
} from "../../shared/results.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import {
  type ResultFinding,
  type Results,
} from "../../shared/schema/results.ts";
import { dayText } from "../lib/results.ts";
import { FindingCount, FindingList } from "./Results.tsx";
import { CostBot } from "./TaskCosts.tsx";

const names: Record<Outcome, string> = {
  fixed: "Fixed",
  refused: "Refused",
  open: "Still open",
  closed: "Closed, no answer",
  unknown: "Not known",
  unasked: "Nobody asked for it",
};

// Only once the Chief of Staff left out a reviewer.
const leftOutNames: Record<keyof LeftOut, string> = {
  left: "Left out",
  late: "Started later",
  bugs: "Found a bug",
};

// Most projects have none of these.
const rare: Outcome[] = ["closed", "unknown", "unasked"];

type Row = {
  id: string;
  name: ReactNode;
  note?: string;
  // Only one part of the findings of the reviewer above it, with the name of that part.
  part?: string;
  // Absent when nobody knows them.
  pulls?: number;
  comments: ResultFinding[];
  fates: Record<Outcome, ResultFinding[]>;
  // Only for a whole reviewer.
  leftOut?: LeftOut;
};

type Found = ReturnType<typeof broughtIn>;

function Table({
  results,
  days,
  found: { reviewers, unknown },
  leftOut,
}: {
  results: Results;
  days: ProjectDays;
  found: Found;
  leftOut: Map<string, LeftOut>;
}) {
  // The row and the column whose comments are on screen.
  const [open, setOpen] = useState<{ row: string; column: string }>();
  const since =
    Date.parse(results.since) > Date.now() - days * 24 * 60 * 60_000 &&
    `Ducky counts since ${dayText(results.since)}.`;
  const rows: Row[] = [
    ...reviewers.flatMap(({ botId, comments, fates, pulls }): Row[] => {
      const name = <CostBot botId={botId} />;
      return [
        {
          ...{ id: botId, name, comments, fates, pulls: pulls.length },
          leftOut: leftOut.get(botId),
        },
        ...byPart(comments).map(({ part, comments }) => ({
          ...{ id: `${botId} ${part ?? "none"}`, name, comments },
          part: part ? partNames[part] : "Without a part",
          fates: fatesOf(comments),
        })),
      ];
    }),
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
    ...outcomes
      .filter(
        (id) => !rare.includes(id) || rows.some((r) => r.fates[id].length),
      )
      .map((id): (typeof columns)[number] => [
        names[id],
        (row) => row.fates[id],
      ]),
  ];
  const outs = rows.some((r) => r.leftOut?.left.length)
    ? (["left", "late", "bugs"] as const)
    : [];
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
              {outs.map((id) => (
                <th scope="col" key={id}>
                  {leftOutNames[id]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { id, name, note, part, pulls } = row;
              return (
                <tr key={id} className={part && "part-row"}>
                  <th scope="row">
                    {part ?? name}
                    {note && <small>{note}</small>}
                  </th>
                  <td>{pulls ?? (part ? "" : "–")}</td>
                  {columns.map(([column, of]) => {
                    const isOpen = open?.row === id && open.column === column;
                    return (
                      <td key={column}>
                        <FindingCount
                          count={of(row).length}
                          name={part ? `${column}, ${part}` : column}
                          open={isOpen}
                          toggle={() =>
                            setOpen(isOpen ? undefined : { row: id, column })
                          }
                        />
                      </td>
                    );
                  })}
                  {outs.map((id) => (
                    <td key={id}>{row.leftOut?.[id].length}</td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!!shown?.length && (
        <div className="panel shown-findings">
          <h3>
            {row!.name}
            {row!.part && ` · ${row!.part}`} · {column![0]}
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
        “Comments” is the sum of the columns after it
        {!!outs.length && `, until “${leftOutNames.left}”`}. A reviewer with few
        comments is not always useless, because the code can be good.{" "}
        {!!outs.length &&
          "The Chief of Staff left out a reviewer when it saw nothing for it in the change. A bug that this one found later shows that it was wrong. "}
        {since}
      </p>
    </>
  );
}

// What each reviewer of a project brought in the last days. A project without bots can still
// have results.
export function Brought({
  results,
  project,
  days,
  hasBots,
}: {
  results: Results;
  project: DuckyProject;
  days: ProjectDays;
  hasBots: boolean;
}) {
  const about = { days, projectId: project.id };
  const brought = broughtIn(results, about);
  const leftOut = new Map(
    reviewersIn(results, project.id).map((botId) => [
      botId,
      leftOutIn(results, { ...about, botId }),
    ]),
  );
  const isListed = (id: string) =>
    brought.reviewers.some((r) => r.botId === id);
  const found = {
    ...brought,
    reviewers: [
      ...brought.reviewers,
      // One that only was left out has a row too.
      ...[...leftOut].flatMap(([botId, { left }]) =>
        left.length && !isListed(botId)
          ? [{ botId, comments: [], fates: fatesOf([]), pulls: [] }]
          : [],
      ),
    ],
  };
  if (!hasBots && !found.reviewers.length && !found.unknown.comments.length)
    return null;
  return (
    <section aria-label="What the reviewers bring">
      <h2>What the reviewers bring</h2>
      <p className="muted">
        The last {days} days. A comment is fixed or refused when the answer in
        its thread says so.
      </p>
      <Table results={results} days={days} found={found} leftOut={leftOut} />
    </section>
  );
}
