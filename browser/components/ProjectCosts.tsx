import { useState, type ReactNode } from "react";
import { costStepName, costText, isUnknown, moneyText } from "../lib/costs.ts";
import { useDucky } from "../lib/ducky.ts";
import { projectHash } from "../lib/navigation.ts";
import { type Cost, type CostPeriod } from "../../shared/schema/costs.ts";
import { taskName } from "../../shared/tasks.ts";
import {
  CostBot,
  CostState,
  estimate,
  incomplete,
  unread,
} from "./TaskCosts.tsx";
import { useProjectCosts } from "./useCosts.ts";

type Part = { id: string; name: ReactNode; cost: Cost };

// One bar for each part, from the same start, so that they compare. A part without a
// known price has no share.
function Shares({ title, parts }: { title: string; parts: Part[] }) {
  const all = parts.reduce((sum, { cost }) => sum + (cost.amount ?? 0), 0);
  return (
    <div>
      <h3>{title}</h3>
      <ul className="cost-shares" aria-label={title}>
        {parts.map((part) => {
          const { amount } = part.cost;
          const share = amount && all ? (amount / all) * 100 : 0;
          return (
            <li key={part.id}>
              <span>{part.name}</span>
              <b>{costText(part.cost).main}</b>
              {amount !== undefined && (
                <>
                  <i aria-hidden>
                    <i style={{ width: share + "%" }} />
                  </i>
                  <small>
                    {share > 0 && share < 1 ? "<1%" : Math.round(share) + "%"}
                  </small>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Figure({
  name,
  value,
  note,
}: {
  name: string;
  value: string;
  note?: string;
}) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        <b>{value}</b>
        {note && <small>{note}</small>}
      </dd>
    </div>
  );
}

function Period({
  period: { total, merged, tasks, bots, steps, chats },
  projectId,
}: {
  period: CostPeriod;
  projectId: string;
}) {
  const { shown } = useDucky();
  const titleOf = (id: string) =>
    shown.tasks.find((t) => t.id === id)?.title ?? taskName(id);
  // Without a part, the total still says when something could not be read.
  if (!bots.length && !chats && !total.partial)
    return <p className="empty">No agent worked in these days.</p>;
  const all = costText(total);
  const talks = chats && costText(chats);
  return (
    <>
      <dl>
        <Figure name="Total" value={all.main} note={all.more} />
        <Figure
          name="Average for a merged task"
          value={
            merged.average === undefined
              ? merged.count
                ? "Unknown"
                : "None yet"
              : moneyText(merged.average)
          }
          note={
            merged.count
              ? `${merged.count} merged task${merged.count > 1 ? "s" : ""}` +
                (merged.partial && merged.average !== undefined
                  ? " · Not complete"
                  : "")
              : undefined
          }
        />
        {talks && (
          <Figure
            name="Conversations of the project"
            value={talks.main}
            note={talks.more}
          />
        )}
      </dl>
      {bots.length > 0 && (
        <div className="cost-parts">
          {tasks.length > 0 && (
            <div>
              <h3>Most expensive tasks</h3>
              <ol aria-label="Most expensive tasks">
                {tasks.map(({ taskId, cost }) => (
                  <li key={taskId}>
                    <a href={projectHash(projectId, { taskId })}>
                      {titleOf(taskId)}
                    </a>
                    <b>{costText(cost).main}</b>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <Shares
            title="By bot"
            parts={bots.map(({ botId, cost }) => ({
              id: botId ?? "none",
              name: <CostBot botId={botId} />,
              cost,
            }))}
          />
          <Shares
            title="By step"
            parts={steps.map(({ step, cost }) => ({
              id: step,
              name: costStepName(step),
              cost,
            }))}
          />
        </div>
      )}
      <p className="muted">
        {isUnknown(total)
          ? unread
          : (total.partial ? incomplete + " " : "") + estimate}
      </p>
    </>
  );
}

// What the agents of a project cost lately.
export function ProjectCosts({ projectId }: { projectId: string }) {
  const [days, setDays] = useState<CostPeriod["days"]>(7);
  const { data, error, refetch } = useProjectCosts(projectId);
  const period = data?.periods.find((p) => p.days === days);
  return (
    <section className="project-costs" aria-label="Costs">
      <h2>
        Costs
        <span className="scope" role="group" aria-label="Days">
          {([7, 30] as const).map((count) => (
            <button
              key={count}
              aria-pressed={count === days}
              onClick={() => setDays(count)}
            >
              {count} days
            </button>
          ))}
        </span>
      </h2>
      <div className="panel">
        {period && <Period period={period} projectId={projectId} />}
        {(!data || error) && (
          <CostState error={error} retry={() => void refetch()} />
        )}
      </div>
    </section>
  );
}
