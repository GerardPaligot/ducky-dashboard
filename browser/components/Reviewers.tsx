import { ArrowUpRight, Download } from "lucide-react";
import { useState } from "react";
import {
  compareReviewers,
  enoughPulls,
  fateNames,
  importanceNames,
  notEnough,
  orphansIn,
  resultPeriods,
  unjudged,
  type ResultDays,
  type Reviewer,
} from "../../shared/results.ts";
import { toCsv } from "../../shared/results-csv.ts";
import {
  type Fate,
  type Importance,
  type ResultFinding,
  type Results,
} from "../../shared/schema/results.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { guideAt } from "../lib/guide.ts";
import { botCostText, dayText, perBugText } from "../lib/results.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { FindingList, Periods, ResultState } from "./Results.tsx";
import { CostBot, deleted } from "./TaskCosts.tsx";
import { useProjectCosts } from "./useCosts.ts";
import { useResults } from "./useResults.ts";

// Some findings of a reviewer, which one number opens.
type Kind = {
  id: string;
  name: string;
  textOf: (count: number) => string;
  of: (reviewer: Reviewer) => ResultFinding[];
};

const ofValue = (id: Importance, textOf: Kind["textOf"]): Kind => ({
  ...{ id, name: importanceNames[id], textOf },
  of: ({ own }) => own.importance[id],
});

const ofFate = (id: Fate, text: string): Kind => ({
  ...{ id, name: fateNames[id], textOf: (count) => `${count} ${text}` },
  of: ({ own }) => own.fates[id],
});

const values = [
  ofValue("bug", (count) => counted(count, "real bug")),
  ofValue("test", (count) => counted(count, "missing test")),
  ofValue("improvement", (count) => counted(count, "small improvement")),
  ofValue("none", (count) => `${count} of no value`),
];

const waiting: Kind = {
  ...{ id: "unjudged", name: unjudged },
  textOf: (count) => `${count} not judged`,
  of: ({ own }) => own.unjudged,
};

// The parts of a bar, from the left. Each id is a class with its color.
const segments = [...values, waiting];

const alone: Kind = {
  ...{ id: "only", name: "Only this bot" },
  textOf: (count) => String(count),
  of: ({ own }) => own.only,
};

const attention = [
  ofFate("refused", "refused"),
  ofFate("open", "left open"),
  ofFate("closed", "closed without an answer"),
  waiting,
];

const kinds = [...segments, alone, ...attention];

const columns = ["Reviewer", "What it found", alone.name, "Cost"];

// The findings on screen. Those without a known bot have no row and no kind.
type Open = { row: string; kind: string };

const orphaned: Open = { row: "", kind: "" };

type RowProps = {
  reviewer: Reviewer;
  project: DuckyProject;
  results: Results;
  costs: ReturnType<typeof useProjectCosts>;
  days: ResultDays;
  // The largest number of findings of a row, which fills the bar.
  most: number;
  // The kind that is open in this row.
  open?: string;
  toggle: (kind: string) => void;
};

function Row({ reviewer, open, toggle, most, ...rest }: RowProps) {
  const { project, results, costs, days } = rest;
  const { data, show } = useDucky();
  const { botId, judged, matched, own, total, worked } = reviewer;
  const { only } = own;
  const { length: bugs } = own.importance.bug;
  const bot = data.bots?.find((b) => b.id === botId)?.name ?? deleted;
  const some = (list: Kind[]) => list.filter((k) => k.of(reviewer).length);
  const count = (
    kind: Kind,
    text = kind.textOf(kind.of(reviewer).length),
    label = text,
  ) => (
    <button
      key={kind.id}
      className="finding-count"
      aria-expanded={open === kind.id}
      aria-label={`${label}, ${bot}`}
      onClick={() => toggle(kind.id)}
    >
      {text}
    </button>
  );
  // A phone hides the header, and shows these names in its place.
  const part = (index: number) => (
    <span className="part-name" aria-hidden>
      {columns[index]}
    </span>
  );
  const share = `${only.length} of ${matched.length}`;
  const notes = some(attention);
  const shown = kinds.find((k) => k.id === open);
  const findings = shown?.of(reviewer) ?? [];
  return (
    <>
      <tr role="row" className="reviewer">
        <th role="rowheader" scope="row">
          {part(0)}
          <div>
            <button
              onClick={() =>
                show({ ...{ kind: "bot", project, id: botId }, results: true })
              }
            >
              <CostBot botId={botId} />
            </button>
            <small>
              {own.pulls.length
                ? counted(own.pulls.length, "pull request")
                : "No finished review"}
            </small>
          </div>
        </th>
        <td role="cell">
          {part(1)}
          <div>
            {total ? (
              <>
                {/* The numbers below do the same with the keyboard. */}
                <div className="found-bar" aria-hidden>
                  {some(segments).map((kind) => (
                    <span
                      key={kind.id}
                      className={kind.id}
                      style={{
                        width: `${(kind.of(reviewer).length / most) * 100}%`,
                      }}
                      onClick={() => toggle(kind.id)}
                    />
                  ))}
                </div>
                {judged.length ? (
                  <div className="counts">
                    {some(values).map((k) => count(k))}
                  </div>
                ) : (
                  "None judged yet"
                )}
              </>
            ) : (
              "Nothing found"
            )}
          </div>
        </td>
        <td role="cell">
          {part(2)}
          <div className="counts">
            {only.length
              ? count(alone, share, `${share}, only this bot`)
              : matched.length
                ? `None of ${matched.length}`
                : "–"}
          </div>
        </td>
        <td role="cell">
          {part(3)}
          <div>
            <b>{botCostText(costs, { botId, days, isUsed: worked })}</b>
            {worked && (
              <small>
                {perBugText(own)}
                {bugs > 0 && " for each real bug"}
              </small>
            )}
            {/* The cost counts a bug once, also when several findings are about it. */}
            {worked && own.bugs < bugs && (
              <small>
                {counted(bugs, "finding")} about {counted(own.bugs, "bug")}
              </small>
            )}
          </div>
        </td>
      </tr>
      {(notes.length > 0 || own.causes.length > 0) && (
        <tr role="row" className="remarks">
          <td role="cell" colSpan={columns.length}>
            <div className="counts">
              {notes.map((k) => count(k))}
              {own.causes.length > 0 && (
                <span>
                  {counted(own.causes.length, "problem")} found after a merge
                  <span className="sr-only">, {bot}</span>
                </span>
              )}
            </div>
          </td>
        </tr>
      )}
      {shown && findings.length > 0 && (
        <tr role="row">
          <td role="cell" colSpan={columns.length}>
            <FindingList
              key={shown.id}
              name={shown.name}
              findings={findings}
              results={results}
            />
          </td>
        </tr>
      )}
    </>
  );
}

function Table({
  project,
  results,
  costs,
}: Pick<RowProps, "project" | "results" | "costs">) {
  const [days, setDays] = useState<ResultDays>(30);
  const [open, setOpen] = useState<Open>();
  const { enough, few } = compareReviewers(results, {
    ...{ days, projectId: project.id },
  });
  const orphans = orphansIn(results, days);
  const rows = [...enough, ...few];
  if (!rows.length && !results.findings.length)
    return (
      <p className="empty">
        No review is recorded yet. Ducky counts since {dayText(results.since)}.
      </p>
    );
  const isOpen = ({ row, kind }: Open) =>
    open?.row === row && open.kind === kind;
  const toggle = (next: Open) => setOpen(isOpen(next) ? undefined : next);
  const most = Math.max(...rows.map((r) => r.total));
  const legend = segments.filter((k) => rows.some((r) => k.of(r).length));
  const lines = (list: Reviewer[]) =>
    list.map((reviewer) => {
      const { botId: row } = reviewer;
      return (
        <Row
          key={row}
          {...{ reviewer, project, results, costs, days, most }}
          open={open?.row === row ? open.kind : undefined}
          toggle={(kind) => toggle({ row, kind })}
        />
      );
    });
  return (
    <>
      <Periods days={days} choose={setDays} periods={resultPeriods} />
      {rows.length > 0 && (
        <>
          {legend.length > 0 && (
            <ul className="found-legend" aria-label="Colors of the bars">
              {legend.map(({ id, name }) => (
                <li key={id}>
                  <i className={id} aria-hidden />
                  {name}
                </li>
              ))}
            </ul>
          )}
          {/* A phone shows the rows as blocks, which would end the roles of a table. */}
          <table role="table" className="panel compared">
            <thead role="rowgroup">
              <tr role="row">
                {columns.map((name) => (
                  <th role="columnheader" scope="col" key={name}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            {enough.length > 0 && (
              <tbody role="rowgroup">{lines(enough)}</tbody>
            )}
            {few.length > 0 && (
              <tbody role="rowgroup">
                <tr role="row" className="few">
                  <th
                    role="rowheader"
                    scope="rowgroup"
                    colSpan={columns.length}
                  >
                    {notEnough}
                  </th>
                </tr>
                {lines(few)}
              </tbody>
            )}
          </table>
        </>
      )}
      {orphans.length > 0 && (
        <div className="orphans">
          <p>
            <button
              className="finding-count"
              aria-expanded={isOpen(orphaned)}
              onClick={() => toggle(orphaned)}
            >
              {counted(orphans.length, "finding")}
            </button>{" "}
            {orphans.length === 1 ? "has" : "have"} no known bot.
          </p>
          {isOpen(orphaned) && (
            <FindingList
              name="No known bot"
              findings={orphans}
              results={results}
            />
          )}
        </div>
      )}
      {rows.length > 0 ? (
        <p className="muted">
          A bot with fewer than {enoughPulls} pull requests is not compared, and
          the costs are estimates.{" "}
          <a
            className="result-link"
            href={guideAt("compare-the-reviewers-of-a-project")}
            target="_blank"
            rel="noreferrer"
          >
            What these numbers mean <ArrowUpRight />
          </a>
        </p>
      ) : (
        !orphans.length && (
          <p className="empty">Nothing is recorded for this choice.</p>
        )
      )}
    </>
  );
}

// Gives the numbers of a project as a file. The demo can do it too, because no server does.
function useExport(project: DuckyProject) {
  const { data, report } = useDucky();
  return (results: Results) => {
    const nameOf = (id: string) => data.bots?.find((b) => b.id === id)?.name;
    const file = new Blob([toCsv(results, nameOf)], { type: "text/csv" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = `results-${project.name.replace(/[^\w-]+/g, "-")}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
    report("Results exported");
  };
}

// What the bots that review a project find and cost, in one table.
export function Reviewers({ project }: { project: DuckyProject }) {
  const { data, error, refetch } = useResults(project.id);
  const costs = useProjectCosts(project.id);
  const save = useExport(project);
  return (
    <section aria-label="Results of the reviewers">
      <h2>
        Results of the reviewers
        {data && (
          <button className="secondary ml-auto" onClick={() => save(data)}>
            <Download />
            Export CSV
          </button>
        )}
      </h2>
      {data && <Table project={project} results={data} costs={costs} />}
      {(!data || error) && (
        <ResultState error={error} retry={() => void refetch()} />
      )}
    </section>
  );
}
