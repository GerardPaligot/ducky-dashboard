import { hasCode } from "../../shared/tasks.ts";
import { useState } from "react";
import { repositoryOf } from "../../shared/links.ts";
import {
  fateNames,
  importanceNames,
  outcomeOf,
  unjudged,
} from "../../shared/results.ts";
import { type PR } from "../../shared/schema/pulls.ts";
import {
  importance,
  type Importance,
  type ResultFinding,
  type Results,
  type ResultWork,
} from "../../shared/schema/results.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { dayText, fixText, problemsIn } from "../lib/results.ts";
import { timeText } from "../../shared/state/times.ts";
import { CausedBy } from "./CausedBy.tsx";
import { ClickNote } from "./ClickNotes.tsx";
import { Author, Fact, PullLink, ResultState } from "./Results.tsx";
import { WorkCause } from "./WorkCause.tsx";
import { useKeptFocus } from "./useKeptFocus.ts";
import { useResults, useVerdict } from "./useResults.ts";

function Rounds({ work, results }: { work: ResultWork; results: Results }) {
  const { asked, changes, conflicts, pull, questions, sentBack, waited } = work;
  const read = results.pulls.find((p) => p.number === pull);
  return (
    <dl className="facts">
      <Fact name="Sent back by the final check">{sentBack}</Fact>
      <Fact name="Fixes of conflicts">{conflicts}</Fact>
      {read && <Fact name="Commits that failed in CI">{read.failures}</Fact>}
      <Fact name="Changes that you asked for">{changes}</Fact>
      <Fact
        name="Questions for you"
        note={asked > 0 && `They waited ${timeText(asked)}.`}
      >
        {questions}
      </Fact>
      <Fact name="Waited for you, with the questions">
        {timeText(waited.you)}
      </Fact>
      <Fact name="Waited for CI">{timeText(waited.ci)}</Fact>
      <Fact name="Waited for a place">{timeText(waited.place)}</Fact>
    </dl>
  );
}

const alone = "alone";

const pullsIn = (repository: string, prs: PR[]) =>
  prs
    .filter((p) => repositoryOf(p.url) === repository.toLowerCase())
    .map((p) => p.number);

// One of them can have another importance: the owner judged it before a check put it here,
// or it is of the bot that did the check.
const worthOf = (problem: ResultFinding[]) =>
  problem.find((f) => f.importance)?.importance;

function Problems({
  projectId,
  title,
  findings,
  results,
}: {
  projectId: string;
  title: string;
  findings: ResultFinding[];
  results: Results;
}) {
  const form = `verdict:findings:${projectId}:${findings[0]?.id}`;
  const act = useVerdict(title, "Your choice is saved", form);
  const [moved, setMoved] = useState("");
  // The line of a finding moves to its new problem.
  const area = useKeptFocus<HTMLDivElement>(
    `[data-finding="${CSS.escape(moved)}"]`,
  );
  const problems = problemsIn(findings);
  const nameOf = (problem: ResultFinding[], i: number) => {
    const value = worthOf(problem);
    return `Problem ${i + 1} · ${value ? importanceNames[value] : unjudged}`;
  };
  return (
    <div {...area}>
      <ol className="problems" aria-label="Problems">
        {problems.map((problem, i) => {
          const [first] = problem;
          const { id, pull } = first;
          const value = worthOf(problem) ?? "";
          const others = problems
            .map((p, at) => ({ first: p[0], name: nameOf(p, at), at }))
            .filter((p) => p.at !== i && p.first.pull === pull);
          return (
            <li key={pull + " " + id} aria-label={"Problem " + (i + 1)}>
              <div className="problem">
                <b>Problem {i + 1}</b>
                {problem.some((f) => f.byYou) && <small>Your choice</small>}
                <select
                  aria-label={"Importance of problem " + (i + 1)}
                  value={value}
                  onChange={(e) =>
                    act({
                      ...{ type: "judge", projectId, pull, id },
                      importance: e.target.value as Importance,
                    })
                  }
                >
                  {!value && (
                    <option value="" disabled>
                      {unjudged}
                    </option>
                  )}
                  {importance.options.map((option) => (
                    <option key={option} value={option}>
                      {importanceNames[option]}
                    </option>
                  ))}
                </select>
              </div>
              <ul>
                {problem.map((f, place) => {
                  const fixed = fixText(f, results.findings);
                  return (
                    <li key={f.id}>
                      <PullLink url={f.url} number={f.pull} />
                      <span>
                        <Author finding={f} results={results} /> ·{" "}
                        {fateNames[outcomeOf(f)]}
                        <small>
                          {[
                            dayText(f.at),
                            fixed,
                            f.importance !== worthOf(problem) &&
                              (f.importance
                                ? importanceNames[f.importance]
                                : `${unjudged}, because its own bot did the final check`),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </span>
                      {(problem.length > 1 || others.length > 0) && (
                        <span className="part-of">
                          Part of{" "}
                          <select
                            data-finding={f.id}
                            aria-label={`Group of finding ${place + 1} of problem ${i + 1}`}
                            value=""
                            onChange={(e) => {
                              const to = e.target.value;
                              setMoved(f.id);
                              act({
                                ...{ type: "group", projectId, pull, id: f.id },
                                ...(to !== alone && { with: to }),
                              });
                            }}
                          >
                            <option value="">Problem {i + 1}</option>
                            {problem.length > 1 && (
                              <option value={alone}>
                                A problem of its own
                              </option>
                            )}
                            {others.map(({ first, name }) => (
                              <option key={first.id} value={first.id}>
                                Same as {name}
                              </option>
                            ))}
                          </select>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>
      <ClickNote form={form} />
    </div>
  );
}

function Recorded({
  project,
  task,
  prs,
  results,
}: Props & { results: Results }) {
  const works = results.works.filter((w) => w.taskId === task.id);
  const steps = results.steps.filter((s) => s.taskId === task.id);
  const numbers = [
    ...new Set([
      ...pullsIn(results.repository, prs),
      ...[...works, ...steps].flatMap((x) => x.pull ?? []),
    ]),
  ];
  const findings = results.findings.filter((f) => numbers.includes(f.pull));
  return (
    <>
      {!works.length && !steps.length && !findings.length ? (
        <p>
          Ducky has nothing recorded for this task. It counts since{" "}
          {dayText(results.since)}, and does not guess what happened before.
        </p>
      ) : (
        <>
          {works.map((work) => (
            <Rounds key={work.id} work={work} results={results} />
          ))}
          <h4>
            Findings <code>{findings.length}</code>
          </h4>
          {findings.length ? (
            <>
              <p className="muted">
                The final check judges them, and it can be wrong. Your choice
                stays, also after another final check.
              </p>
              <Problems
                projectId={project.id}
                title={task.title}
                findings={findings}
                results={results}
              />
            </>
          ) : (
            <p>No finding is recorded for this task.</p>
          )}
        </>
      )}
      {hasCode(project) ? (
        <CausedBy
          projectId={project.id}
          results={results}
          items={[{ taskId: task.id }, ...numbers.map((pull) => ({ pull }))]}
          pull={numbers[0]}
          title={task.title}
        />
      ) : (
        <WorkCause {...{ project, task, results }} />
      )}
    </>
  );
}

type Props = { project: DuckyProject; task: Task; prs: PR[] };

// What the bots brought to a task, and what the owner can correct.
export function TaskResults(props: Props) {
  const { prs, project, task } = props;
  const { data, error, refetch } = useResults(project.id, {
    taskId: task.id,
    pulls: pullsIn(project.repository, prs),
  });
  return (
    <section className="task-results" aria-label="Results">
      <h3>Results</h3>
      {data && <Recorded {...props} results={data} />}
      {(!data || error) && (
        <ResultState error={error} retry={() => void refetch()} />
      )}
    </section>
  );
}
