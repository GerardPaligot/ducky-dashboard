import { hasCode } from "../../shared/tasks.ts";
import { useState } from "react";
import {
  costOfBot,
  endNames,
  fateNames,
  outcomes,
  importanceNames,
  resultPeriods,
  resultsOf,
  reviewersIn,
  unjudged,
  versionsOf,
  type ResultDays,
} from "../../shared/results.ts";
import {
  importance,
  stepEnd,
  type ResultFinding,
  type Results,
} from "../../shared/schema/results.ts";
import {
  amountText,
  botCostText,
  dayText,
  perBugText,
  pullLink,
  reasonsOf,
} from "../lib/results.ts";
import { counted } from "../../shared/state/stage-line.ts";
import { timeText } from "../../shared/state/times.ts";
import { whenText } from "../../shared/when.ts";
import {
  Behind,
  Fact,
  FindingCount,
  FindingList,
  Periods,
  PullLink,
  ResultState,
} from "./Results.tsx";
import { CostState, estimate } from "./TaskCosts.tsx";
import { useProjectCosts } from "./useCosts.ts";
import { useResults } from "./useResults.ts";

type Group = { name: string; findings: ResultFinding[]; note?: string };

// Some numbers of findings. Each one opens its list under it, one at a time.
function Counts({ groups, results }: { groups: Group[]; results: Results }) {
  const [open, setOpen] = useState<string>();
  return (
    <dl className="facts">
      {groups.map(({ name, findings, note }) => (
        <Fact
          key={name}
          name={name}
          note={note}
          more={
            name === open &&
            findings.length > 0 && (
              <FindingList name={name} findings={findings} results={results} />
            )
          }
        >
          <FindingCount
            count={findings.length}
            name={name}
            open={name === open}
            toggle={() => setOpen(name === open ? undefined : name)}
          />
        </Fact>
      ))}
    </dl>
  );
}

// The instructions that the bot had, to compare what it did before and after a change.
function Versions({
  results,
  botId,
  value,
  choose,
}: {
  results: Results;
  botId: string;
  value?: string;
  choose: (instructions?: string) => void;
}) {
  const versions = versionsOf(results, botId);
  if (versions.length < 2) return null;
  const days = versions.map((v) => dayText(v.since));
  const twice = new Set(days).size < days.length;
  return (
    <label className="versions">
      Instructions
      <select
        value={value ?? ""}
        onChange={(e) => choose(e.target.value || undefined)}
      >
        <option value="">All of them</option>
        {versions.map(({ instructions, since }, i) => (
          <option key={instructions} value={instructions}>
            First used {twice ? whenText(since) : "on " + days[i]}
          </option>
        ))}
      </select>
      <small>
        They changed. Choose one of them to compare the results before and
        after.
      </small>
    </label>
  );
}

function Numbers({
  results,
  costs,
  botId,
  projectId,
}: {
  results: Results;
  costs: ReturnType<typeof useProjectCosts>;
  botId: string;
  projectId: string;
}) {
  const [days, setDays] = useState<ResultDays>(30);
  const [instructions, setInstructions] = useState<string>();
  const own = resultsOf(results, botId, { days, instructions, projectId });
  const { causes, clean, ends, pulls, unsure } = own;
  // The same as on the page of the project. Only its steps tell the instructions apart.
  const pulled = hasCode(results);
  const reviews = pulled && reviewersIn(results, projectId).includes(botId);
  const reasons = reasonsOf(own.left);
  const { failed, finished, stopped, unsure: unknown } = ends;
  const cost = instructions
    ? amountText(own.cost)
    : botCostText(costs, {
        ...{ botId, days },
        isUsed: failed + finished + stopped + unknown > 0,
      });
  const worked = pulls.length > 0 || stepEnd.options.some((end) => ends[end]);
  return (
    <>
      <Periods days={days} choose={setDays} periods={resultPeriods} />
      <Versions
        results={results}
        botId={botId}
        value={instructions}
        choose={setInstructions}
      />
      {!worked ? (
        <>
          <p className="empty">
            Nothing is recorded for this choice. Ducky counts since{" "}
            {dayText(results.since)}.
          </p>
          {!instructions && costOfBot(costs.data, botId, days) && (
            <>
              <dl className="facts">
                <Fact name="Cost">{cost}</Fact>
              </dl>
              <p className="muted">
                A conversation, and work that still goes on, have a cost and no
                result here. {estimate}
              </p>
            </>
          )}
        </>
      ) : (
        <>
          {pulled && (
            <Behind
              pulls={pulls.length}
              what={reviews ? "reviewed pull request" : "pull request"}
            />
          )}
          {reviews && (
            <>
              <section>
                <h3>Findings</h3>
                <Counts
                  results={results}
                  groups={[
                    ...importance.options.map((id) => ({
                      name: importanceNames[id],
                      findings: own.importance[id],
                    })),
                    { name: unjudged, findings: own.unjudged },
                    {
                      name: "Found by this bot only",
                      findings: own.only,
                      note: "No other bot reported the same problem. Only judged findings count.",
                    },
                    {
                      name: "Said bug, judged less",
                      findings: own.saidBug,
                      note: "The bot said that it is a bug, and the final check or you said less.",
                    },
                    {
                      name: "Judged bug, said less",
                      findings: own.missedBug,
                      note: "The bot said that it is less than a bug, and the final check or you said that it is one.",
                    },
                  ]}
                />
                <dl className="facts">
                  <Fact
                    name="Reviews without a finding"
                    note={
                      unsure.length > 0 &&
                      `Ducky cannot tell for ${counted(unsure.length, "other pull request")}.`
                    }
                  >
                    {clean.length}
                  </Fact>
                </dl>
              </section>
              <section>
                <h3>What happened to them</h3>
                <Counts
                  results={results}
                  groups={outcomes
                    .filter((id) => id !== "unasked" || own.fates[id].length)
                    .map((id) => ({
                      name: fateNames[id],
                      findings: own.fates[id],
                    }))}
                />
                <p className="muted">
                  The author fixes almost every finding, so this says nothing
                  about their quality.
                </p>
              </section>
            </>
          )}
          <section>
            <h3>Time and cost</h3>
            <dl className="facts">
              <Fact name="Median time of work">{timeText(own.worked)}</Fact>
              <Fact name="Median time of waiting">{timeText(own.waited)}</Fact>
              <Fact name="Cost">{cost}</Fact>
              {reviews && (
                <Fact name="Cost for each real bug">{perBugText(own)}</Fact>
              )}
            </dl>
            <p className="muted">{estimate}</p>
          </section>
          <section>
            <h3>How its steps ended</h3>
            <dl className="facts">
              {stepEnd.options.flatMap((end) =>
                ends[end]
                  ? [
                      <Fact
                        key={end}
                        name={endNames[end]}
                        note={reasons
                          .filter((r) => r.end === end)
                          .map(({ count, reason }) => (
                            <span key={reason} className="block">
                              {count} × {reason}
                            </span>
                          ))}
                      >
                        {ends[end]}
                      </Fact>,
                    ]
                  : [],
              )}
            </dl>
          </section>
          {reviews && (
            <section>
              <h3>
                Problems found after a merge <code>{causes.length}</code>
              </h3>
              <p className="muted">
                {causes.length
                  ? "You said that a pull request which it reviewed caused them."
                  : "You choose the cause in the panel of a task or of a pull request."}
              </p>
              {causes.length > 0 && (
                <ul className="cause-list" aria-label="Problems after a merge">
                  {causes.map(({ at, cause, item }) => (
                    <li key={JSON.stringify(item)}>
                      <PullLink url={pullLink(results, cause)} number={cause} />
                      caused{" "}
                      {"pull" in item
                        ? "the problem of #" + item.pull
                        : "the problem of the task " + item.taskId}{" "}
                      · {dayText(at)}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}

// What a bot brought to its project, from what Ducky recorded.
export function BotResults({
  projectId,
  botId,
}: {
  projectId: string;
  botId: string;
}) {
  const { data, error, refetch } = useResults(projectId);
  const costs = useProjectCosts(projectId);
  return (
    <div className="bot-results">
      {data && (
        <Numbers
          results={data}
          costs={costs}
          botId={botId}
          projectId={projectId}
        />
      )}
      {(!data || error) && (
        <ResultState error={error} retry={() => void refetch()} />
      )}
      {data && (!costs.data || costs.error) && (
        <CostState error={costs.error} retry={() => void costs.refetch()} />
      )}
    </div>
  );
}
