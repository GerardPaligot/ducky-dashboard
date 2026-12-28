import { useState, type ReactNode } from "react";
import {
  coversLast,
  decisionsIn,
  enoughPulls,
  isEnough,
  notEnough,
  projectPeriods,
  projectResults,
  workflowIn,
  type ProjectDays,
} from "../../shared/results.ts";
import { type CostPeriod } from "../../shared/schema/costs.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Results } from "../../shared/schema/results.ts";
import { stepNames } from "../../shared/workflows.ts";
import { moneyText } from "../lib/costs.ts";
import {
  amountText,
  changeText,
  counted,
  dayText,
  moneyChange,
  notWhole,
  timeText,
} from "../lib/results.ts";
import { Brought } from "./Brought.tsx";
import { ProjectCosts } from "./ProjectCosts.tsx";
import { Fact, Periods, ResultState } from "./Results.tsx";
import { useProjectCosts } from "./useCosts.ts";
import { useResults } from "./useResults.ts";

const none = "None yet";

// It leaves out the tasks without a known amount, so it is not the least that it can be.
const averageText = ({ amount }: { amount?: number }) =>
  amount === undefined ? "Unknown" : moneyText(amount);

const minute = 60_000;
const percent = (part: number) => Math.round(part * 100) + "%";
const points = (part: number) => counted(Math.round(part * 100), "point");

type Shown = {
  results: Results;
  project: DuckyProject;
  days: ProjectDays;
};

// Undefined when one of them is not known.
const changeOf = (
  now: number | undefined,
  before: number | undefined,
  textOf: (size: number) => string,
  unit?: number,
) =>
  now === undefined || before === undefined
    ? undefined
    : changeText(now, before, textOf, unit);

function HowItGoes({
  results,
  project,
  days,
  period,
  missing,
}: Shown & {
  period?: CostPeriod;
  // What to say without the costs.
  missing: string;
}) {
  const { now, before } = projectResults(results, project.id, days);
  const compared =
    before && isEnough(now.pulls) && isEnough(before.pulls)
      ? before
      : undefined;
  const merged = period?.merged;
  const mergedBefore = compared && period?.before?.merged;
  const straight = ({ pulls, straight }: typeof now) =>
    pulls ? straight / pulls : undefined;
  const cost = merged && { ...merged, amount: merged.average };
  const costBefore = mergedBefore && {
    ...mergedBefore,
    amount: mergedBefore.average,
  };
  const figures: {
    name: string;
    value: string;
    note?: string;
    change?: string;
  }[] = [
    {
      name: "Merged tasks",
      value: merged ? String(merged.count) : missing,
      // The other numbers need a workflow.
      note:
        merged && merged.count !== now.pulls
          ? `${counted(now.pulls, "pull request")} with a workflow${coversLast(results, days) ? "" : " since " + dayText(results.since)}`
          : undefined,
      change: changeOf(merged?.count, mergedBefore?.count, String),
    },
    {
      name: "Median time from the start to the merge",
      value: now.pulls ? timeText(now.toMerge) : none,
      change: changeOf(now.toMerge, compared?.toMerge, timeText, minute),
    },
    {
      name: "Part that waited for you",
      value: now.share === undefined ? none : percent(now.share),
      note: now.pulls ? `Median: ${timeText(now.forYou)}` : undefined,
      change: changeOf(now.share, compared?.share, points, 0.01),
    },
    {
      name: "Cost for a merged task",
      value: !cost ? missing : cost.count ? averageText(cost) : none,
      note: cost?.partial && !costBefore ? "Not complete" : undefined,
      change:
        cost && costBefore ? (moneyChange(cost, costBefore) ?? notWhole) : "",
    },
    {
      name: "Merged without a return",
      value: now.pulls ? percent(straight(now)!) : none,
      note: now.pulls ? `${now.straight} of ${now.pulls}` : undefined,
      change: changeOf(
        straight(now),
        compared && straight(compared),
        points,
        0.01,
      ),
    },
  ];
  return (
    <section className="project-results" aria-label="How the work goes">
      <h2>How the work goes</h2>
      <div className="panel">
        <dl className="figures">
          {figures.map(({ name, value, note, change }) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                <b>{value}</b>
                {note && <small>{note}</small>}
                {change && <small>{change}</small>}
              </dd>
            </div>
          ))}
        </dl>
        {compared ? (
          <p className="muted">“Before” is the {days} days before these.</p>
        ) : (
          <p>
            <b className="waiting">{notEnough}</b>{" "}
            {!isEnough(now.pulls)
              ? `A comparison needs ${enoughPulls} merged pull requests with a workflow in these ${days} days.`
              : before
                ? `The ${days} days before have only ${counted(before.pulls, "merged pull request")} with a workflow, and a comparison needs ${enoughPulls}.`
                : `Ducky counts since ${dayText(results.since)}, so it does not know all of the ${days} days before.`}
          </p>
        )}
        <p className="muted">
          A return is a change that you asked for, or work that the final check
          sent back.{" "}
          {now.problems
            ? `You found ${counted(now.problems, "problem")} after a merge in these days.`
            : "You noted no problem after a merge in these days."}
        </p>
      </div>
    </section>
  );
}

function TheWorkflow({ results, project, days }: Shown) {
  const steps = workflowIn(results, project.id, days);
  return (
    <section aria-label="The workflow">
      <h2>The workflow</h2>
      {steps.length ? (
        <>
          {/* It is wider than a phone, so the arrow keys must be able to move it. */}
          <div
            className="panel reviewers brought"
            role="region"
            aria-label="Steps of the workflow"
            tabIndex={0}
          >
            <table>
              <thead>
                <tr>
                  {[
                    ...["Step", "Ran", "Median work", "Median waiting"],
                    ...["Cost", "Failed", "Sent back"],
                  ].map((name) => (
                    <th scope="col" key={name}>
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {steps.map((s) => (
                  <tr key={s.step}>
                    <th scope="row">{stepNames[s.step]}</th>
                    <td>{s.ran}</td>
                    <td className="time">{timeText(s.worked)}</td>
                    <td className="time">{timeText(s.waited)}</td>
                    <td className="time">{amountText(s.cost)}</td>
                    <td>{s.failed}</td>
                    <td>{s.returned ?? "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">
            Only the steps that started in these days. “Sent back” counts the
            work that did not pass a final check, or that you sent back after
            one. The cost of “{stepNames.code}” has the message that asks for
            the pull request.
          </p>
        </>
      ) : (
        <p className="empty">
          No step of a workflow started in these days. Ducky counts since{" "}
          {dayText(results.since)}.
        </p>
      )}
    </section>
  );
}

function TheChief({ results, project, days }: Shown) {
  const found = decisionsIn(results, project.id, days);
  const { agreed, alone, ask, back, checks, merge, merged, unanswered } = found;
  const facts: [string, ReactNode, string?][] = [
    ["Merge", merge],
    ["Send back", back],
    [
      "Ask you",
      ask,
      ask
        ? `You answered ${agreed} of these with a merge and no change.`
        : undefined,
    ],
    ...(unanswered ? [["No answer", unanswered] as [string, number]] : []),
    ["Decided without you", `${alone} of ${checks - unanswered}`],
    ["Tasks merged without you", merged],
  ];
  return (
    <section aria-label="The Chief of Staff">
      <h2>The Chief of Staff</h2>
      {checks ? (
        <div className="panel decisions">
          <p>{counted(checks, "final check")} started in these days.</p>
          <dl className="facts">
            {facts.map(([name, value, note]) => (
              <Fact key={name} name={name} note={note}>
                {value}
              </Fact>
            ))}
          </dl>
        </div>
      ) : (
        <p className="empty">No final check started in these days.</p>
      )}
    </section>
  );
}

// How the work of a project goes, what it costs and what the bots bring. One choice of the
// days is for all of it.
export function ProjectResults({
  project,
  hasBots,
}: {
  project: DuckyProject;
  hasBots: boolean;
}) {
  const [days, setDays] = useState<ProjectDays>(30);
  const { data, error, refetch } = useResults(project.id);
  const costs = useProjectCosts(project.id);
  const period = costs.data?.periods.find((p) => p.days === days);
  const shown = data && { results: data, project, days };
  const state = <ResultState error={error} retry={() => void refetch()} />;
  return (
    <>
      <div className="result-days">
        <Periods days={days} choose={setDays} periods={projectPeriods} />
      </div>
      {shown && (
        <>
          <HowItGoes
            {...shown}
            period={period}
            missing={costs.error ? "Unknown" : "Reading…"}
          />
          <TheWorkflow {...shown} />
          <TheChief {...shown} />
        </>
      )}
      {!data && (
        <section aria-label="How the work goes">
          <h2>How the work goes</h2>
          {state}
        </section>
      )}
      {data && error && state}
      <ProjectCosts
        projectId={project.id}
        period={period}
        error={costs.error}
        retry={() => void costs.refetch()}
      />
      {shown && <Brought {...shown} hasBots={hasBots} />}
    </>
  );
}
