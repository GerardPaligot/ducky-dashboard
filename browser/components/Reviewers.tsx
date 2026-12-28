import { Download } from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  enoughPulls,
  importanceNames,
  isEnough,
  notEnough,
  orphansIn,
  resultPeriods,
  resultsOf,
  reviewersIn,
  toCsv,
  unjudged,
  type BotResults,
  type ResultDays,
} from "../../shared/results.ts";
import {
  importance,
  type Fate,
  type ResultFinding,
  type Results,
} from "../../shared/schema/results.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { useDucky } from "../lib/ducky.ts";
import { botCostText, dayText, perBugText, timeText } from "../lib/results.ts";
import { FindingCount, FindingList, Periods, ResultState } from "./Results.tsx";
import { CostBot, estimate } from "./TaskCosts.tsx";
import { useProjectCosts } from "./useCosts.ts";
import { useResults } from "./useResults.ts";

// Shorter than in the panel of a bot, where a line has more room.
const fates: [Fate, string][] = [
  ["fixed", "Fixed"],
  ["refused", "Refused"],
  ["open", "Left open"],
  ["closed", "Closed"],
  ["unknown", "Not known"],
];

const judged = importance.options.map(
  (id) => [id, importanceNames[id]] as const,
);

type Column = { name: string; findings: ResultFinding[] };

const findingsOf = (own: BotResults): Column[] => [
  ...judged.map(([id, name]) => ({ name, findings: own.importance[id] })),
  { name: unjudged, findings: own.unjudged },
  { name: "By it only", findings: own.only },
  ...fates.map(([id, name]) => ({ name, findings: own.fates[id] })),
];

// Nobody knows which ones only one bot found.
const orphanColumns = (orphans: ResultFinding[]): (Column | undefined)[] => [
  ...judged.map(([id, name]) => ({
    name,
    findings: orphans.filter((f) => f.importance === id),
  })),
  { name: unjudged, findings: orphans.filter((f) => !f.importance) },
  undefined,
  ...fates.map(([id, name]) => ({
    name,
    findings: orphans.filter((f) => f.fate === id),
  })),
];

function Table({
  project,
  results,
  costs,
}: {
  project: DuckyProject;
  results: Results;
  costs: ReturnType<typeof useProjectCosts>;
}) {
  const { show } = useDucky();
  const [days, setDays] = useState<ResultDays>(30);
  // The bot and the column whose findings are on screen.
  const [open, setOpen] = useState<{ row: string; name: string }>();
  const all = reviewersIn(results, project.id).map((botId) => ({
    botId,
    own: resultsOf(results, botId, { days, projectId: project.id }),
  }));
  const orphans = orphansIn(results, days);
  // Those that cannot be compared come last.
  const rows = [
    ...all.filter(({ own }) => isEnough(own.pulls.length)),
    ...all.filter(({ own }) => !isEnough(own.pulls.length)),
  ];
  if (!rows.length && !results.findings.length)
    return (
      <p className="empty">
        No review is recorded yet. Ducky counts since {dayText(results.since)}.
      </p>
    );
  const cells = (row: string, columns: (Column | undefined)[]) =>
    columns.map((column, i) => {
      if (!column) return <td key={i}>–</td>;
      const { name, findings } = column;
      const isOpen = open?.row === row && open.name === name;
      return (
        <td key={i}>
          <FindingCount
            count={findings.length}
            name={name}
            open={isOpen}
            toggle={() => setOpen(isOpen ? undefined : { row, name })}
          />
        </td>
      );
    });
  const shown = open && {
    ...open,
    findings:
      (open.row
        ? findingsOf(rows.find((r) => r.botId === open.row)!.own)
        : orphanColumns(orphans)
      ).find((c) => c?.name === open.name)?.findings ?? [],
  };
  const head = (name: string, count: number) => (
    <th scope="colgroup" colSpan={count}>
      {name}
    </th>
  );
  const heads = (names: string[]): ReactNode =>
    names.map((name) => (
      <th scope="col" key={name}>
        {name}
      </th>
    ));
  return (
    <>
      <Periods days={days} choose={setDays} periods={resultPeriods} />
      {/* It is wider than a phone, so the arrow keys must be able to move it. */}
      <div
        className="panel reviewers"
        role="region"
        aria-label="Table of the reviewers"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <td />
              {head("Pull requests", 2)}
              {head("Findings", judged.length + 2)}
              {head("What happened to them", fates.length)}
              {head("Median time", 2)}
              {head("Cost", 2)}
              {head("After a merge", 1)}
            </tr>
            <tr>
              <th scope="col">Bot</th>
              {heads([
                ...["Reviewed", "No finding"],
                ...judged.map(([, name]) => name),
                ...[unjudged, "By it only"],
                ...fates.map(([, name]) => name),
                ...["Work", "Waiting", "Total", "Each real bug", "Problems"],
              ])}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ botId, own }) => {
              const { causes, clean, pulls, unsure } = own;
              return (
                <tr
                  key={botId}
                  className={isEnough(pulls.length) ? undefined : "few"}
                >
                  <th scope="row">
                    <button
                      onClick={() =>
                        show({
                          ...{ kind: "bot", project, id: botId },
                          results: true,
                        })
                      }
                    >
                      <CostBot botId={botId} />
                    </button>
                    {!isEnough(pulls.length) && (
                      <small className="waiting">{notEnough}</small>
                    )}
                  </th>
                  <td>{pulls.length}</td>
                  <td>
                    {clean.length}
                    {unsure.length > 0 && (
                      <small>{unsure.length} not known</small>
                    )}
                  </td>
                  {cells(botId, findingsOf(own))}
                  {pulls.length ? (
                    <>
                      <td className="time">{timeText(own.worked)}</td>
                      <td className="time">{timeText(own.waited)}</td>
                      <td>
                        {botCostText(costs, { botId, days, isUsed: true })}
                      </td>
                      <td>{perBugText(own)}</td>
                    </>
                  ) : (
                    [0, 1, 2, 3].map((i) => <td key={i}>–</td>)
                  )}
                  <td>{causes.length}</td>
                </tr>
              );
            })}
            {orphans.length > 0 && (
              <tr className="few">
                <th scope="row">
                  Unknown bot
                  <small>Nothing says who wrote them</small>
                </th>
                <td>–</td>
                <td>–</td>
                {cells("", orphanColumns(orphans))}
                {[0, 1, 2, 3, 4].map((i) => (
                  <td key={i}>–</td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!!shown?.findings.length && (
        <div className="panel shown-findings">
          <h3>
            {shown.row ? <CostBot botId={shown.row} /> : "Unknown bot"} ·{" "}
            {shown.name}
          </h3>
          <FindingList
            key={shown.row + shown.name}
            name={shown.name}
            findings={shown.findings}
            results={results}
          />
        </div>
      )}
      <p className="muted">
        A bot with fewer than {enoughPulls} pull requests is not compared. The
        author fixes almost every finding, so a fix says nothing about its
        quality. {estimate}
      </p>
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

// The results of the bots that review a project, side by side.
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
