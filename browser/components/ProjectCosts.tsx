import { type ReactNode } from "react";
import {
  compactionCount,
  contextSize,
  costText,
  isUnknown,
} from "../lib/costs.ts";
import { useDucky } from "../lib/ducky.ts";
import { taskHash } from "../lib/navigation.ts";
import { amountText } from "../lib/results.ts";
import { type Cost, type CostPeriod } from "../../shared/schema/costs.ts";
import { taskName } from "../../shared/tasks.ts";
import {
  CostBot,
  CostState,
  estimate,
  incomplete,
  Unpriced,
  unread,
} from "./TaskCosts.tsx";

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
              <b>{amountText(part.cost)}</b>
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

// How large the contexts of the agents of each bot get.
const Contexts = ({ bots }: Pick<CostPeriod, "bots">) => (
  <div className="cost-contexts">
    <table>
      <caption>Context of each bot</caption>
      <thead>
        <tr>
          <th scope="col">Bot</th>
          <th scope="col">Usual largest context</th>
          <th scope="col">Compactions for each agent</th>
        </tr>
      </thead>
      <tbody>
        {bots.map(({ botId, compactions, largest }) => (
          <tr key={botId ?? "none"}>
            <th scope="row">
              <CostBot botId={botId} />
            </th>
            <td>{contextSize(largest)}</td>
            <td>{compactionCount(compactions)}</td>
          </tr>
        ))}
      </tbody>
    </table>
    <p className="muted">
      The context is what one request sends to the model. The usual one is the
      median.
    </p>
  </div>
);

export function Figure({
  name,
  value,
  note,
  change,
}: {
  name: string;
  value: string;
  note?: string;
  // Since the days before.
  change?: string;
}) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        <b>{value}</b>
        {note && <small>{note}</small>}
        {change && <small>{change}</small>}
      </dd>
    </div>
  );
}

function Period({
  period: { total, tasks, bots, chats },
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
                    <a href={taskHash(projectId, taskId, "costs")}>
                      {titleOf(taskId)}
                    </a>
                    <b>{amountText(cost)}</b>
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
        </div>
      )}
      <p className="muted">
        {isUnknown(total)
          ? unread
          : (total.partial ? incomplete + " " : "") + estimate}
      </p>
      <Unpriced cost={total} />
      {bots.length > 0 && <Contexts bots={bots} />}
    </>
  );
}

// What the agents of a project cost in these days.
export function ProjectCosts({
  projectId,
  period,
  error,
  retry,
}: {
  projectId: string;
  // Absent until it is read.
  period?: CostPeriod;
  error: Error | null;
  retry: () => void;
}) {
  return (
    <section className="project-costs" aria-label="Costs">
      <h2>Costs</h2>
      <div className="panel">
        {period && <Period period={period} projectId={projectId} />}
        {(!period || error) && <CostState error={error} retry={retry} />}
      </div>
    </section>
  );
}
