import { hasCode } from "../../shared/tasks.ts";
import { useEffect, useRef, useState, type ReactNode } from "react";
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
import { designNote } from "../../shared/costs.ts";
import { type CostPeriod } from "../../shared/schema/costs.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Results } from "../../shared/schema/results.ts";
import { stepNames } from "../../shared/workflows-words.ts";
import { moneyText } from "../lib/costs.ts";
import {
  amountText,
  changeText,
  dayText,
  moneyChange,
  notWhole,
} from "../lib/results.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { timeText } from "../../shared/state/times.ts";
import { Brought } from "./Brought.tsx";
import { CostState } from "./TaskCosts.tsx";
import { MergeDays } from "./MergeDays.tsx";
import { LastAnswers } from "./LastAnswers.tsx";
import { Figure, ProjectCosts } from "./ProjectCosts.tsx";
import { Fact, Periods, ResultState } from "./Results.tsx";
import { useProjectCosts } from "./useCosts.ts";
import { useResults } from "./useResults.ts";

const none = "None yet";

const first = "How the work goes";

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
  const cost = merged && { ...merged, amount: merged.average };
  const costBefore = mergedBefore && {
    ...mergedBefore,
    amount: mergedBefore.average,
  };
  return (
    <section className="project-results" aria-label={first}>
      <h2>{first}</h2>
      <div className="panel">
        <dl className="figures">
          <Figure
            name="Merged tasks"
            value={merged ? String(merged.count) : missing}
            // The other numbers need a workflow.
            note={
              merged && merged.count !== now.pulls
                ? `${counted(now.pulls, "pull request")} with a workflow${coversLast(results, days) ? "" : " since " + dayText(results.since)}`
                : undefined
            }
            change={changeOf(merged?.count, mergedBefore?.count, String)}
          />
          <Figure
            name="Median time from the start to the merge"
            value={now.pulls ? timeText(now.toMerge) : none}
            change={changeOf(now.toMerge, compared?.toMerge, timeText, minute)}
          />
          <Figure
            name="Part that waited for you"
            value={now.share === undefined ? none : percent(now.share)}
            note={now.pulls ? `Median: ${timeText(now.forYou)}` : undefined}
            change={changeOf(now.share, compared?.share, points, 0.01)}
          />
          <Figure
            name="Cost for a merged task"
            value={!cost ? missing : cost.count ? averageText(cost) : none}
            note={cost?.partial && !costBefore ? "Not complete" : undefined}
            change={
              cost && costBefore
                ? (moneyChange(cost, costBefore) ?? notWhole)
                : undefined
            }
          />
          <Figure
            name="Merged without a return"
            value={
              now.straightShare === undefined
                ? none
                : percent(now.straightShare)
            }
            note={now.pulls ? `${now.straight} of ${now.pulls}` : undefined}
            change={changeOf(
              now.straightShare,
              compared?.straightShare,
              points,
              0.01,
            )}
          />
        </dl>
        {period && <Designs period={period} />}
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
        {period?.mergeDays && (
          <MergeDays mergeDays={period.mergeDays} project={project} />
        )}
      </div>
    </section>
  );
}

// The same without a code service: only the finished works of each day.
const HowItEnds = ({
  period,
  project,
  error,
  retry,
}: {
  period?: CostPeriod;
  project: DuckyProject;
  error: Error | null;
  retry: () => void;
}) => (
  <section className="project-results" aria-label={first}>
    <h2>{first}</h2>
    <div className="panel">
      {period?.mergeDays ? (
        <MergeDays mergeDays={period.mergeDays} project={project} />
      ) : (
        <CostState error={error} retry={retry} />
      )}
    </div>
  </section>
);

// Whether a design makes a merged task cheaper. Nothing while no task had one.
function Designs({ period }: { period: CostPeriod }) {
  const note = designNote(period);
  if (!note) return null;
  const { with: designed, without } = period.designs;
  return (
    <section aria-label="With and without a design">
      <h3>With and without a design</h3>
      <dl className="figures">
        {[
          { name: "With a design", ...designed },
          { name: "Without a design", ...without },
        ].map(({ average, count, name, partial }) => (
          <Figure
            key={name}
            name={name}
            value={count ? averageText({ amount: average }) : none}
            note={
              counted(count, "merged task") + (partial ? " · Not complete" : "")
            }
          />
        ))}
      </dl>
      <p className="muted mt-2">
        This is the average cost of a merged task, with its design, the
        approval, the code, the reviews, the fixes and the final checks. {note}
      </p>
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
            Only the steps that started in these days.{" "}
            {!coversLast(results, days) &&
              `Ducky counts them since ${dayText(results.since)}, so the older ones and their cost are missing here. `}
            “Sent back” counts the work that did not pass a final check, or that
            you sent back after one.{" "}
            {hasCode(project) &&
              `The cost of “${stepNames.code}” has the message that asks for the pull request.`}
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

function TheChief({
  results,
  project,
  days,
  asked,
}: Shown & {
  // The owner came for the last answers.
  asked: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!asked) return;
    heading.current?.scrollIntoView({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  }, []);
  const found = decisionsIn(results, project.id, days);
  const { agreed, alone, answered, ask, back, checks } = found;
  const { merge, merged, review, unanswered } = found;
  const code = hasCode(project);
  const facts: [string, ReactNode, string?][] = [
    [code ? "Merge" : "Finished", merge],
    ["Send back", back],
    ...(review ? [["Ask a reviewer", review] as [string, number]] : []),
    [
      "Ask you",
      ask,
      ask && code
        ? `You answered ${agreed} of these with a merge and no change.`
        : undefined,
    ],
    ...(unanswered ? [["No answer", unanswered] as [string, number]] : []),
    ["Decided without you", `${alone} of ${answered}`],
    ...(code ? [["Tasks merged without you", merged] as [string, number]] : []),
  ];
  return (
    <section aria-label="The Chief of Staff">
      <h2 ref={heading} tabIndex={-1}>
        The Chief of Staff
      </h2>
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
      <LastAnswers project={project} />
    </section>
  );
}

// How the work of a project goes, what it costs and what the bots bring. One choice of the
// days is for all of it.
export function ProjectResults({
  project,
  hasBots,
  toAnswers,
}: {
  project: DuckyProject;
  hasBots: boolean;
  // Whether to show the last answers of the final check first.
  toAnswers: boolean;
}) {
  const [days, setDays] = useState<ProjectDays>(30);
  const { data, error, refetch } = useResults(project.id);
  const costs = useProjectCosts(project.id);
  const period = costs.data?.periods.find((p) => p.days === days);
  const code = hasCode(project);
  const missing = costs.error ? "Unknown" : "Reading…";
  const shown = data && { results: data, project, days };
  const state = <ResultState error={error} retry={() => void refetch()} />;
  return (
    <>
      <div className="result-days">
        <Periods days={days} choose={setDays} periods={projectPeriods} />
      </div>
      {shown && (
        <>
          {/* The figures count merges, and Ducky only sees those of a pull request. */}
          {code ? (
            <HowItGoes {...shown} period={period} missing={missing} />
          ) : (
            <HowItEnds
              {...{ period, project }}
              error={costs.error}
              retry={() => void costs.refetch()}
            />
          )}
          <TheWorkflow {...shown} />
          <TheChief {...shown} asked={toAnswers} />
        </>
      )}
      {!data && (
        <section aria-label={first}>
          <h2>{first}</h2>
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
      {shown && code && <Brought {...shown} hasBots={hasBots} />}
    </>
  );
}
