import { useDucky } from "../lib/ducky.ts";
import {
  contextText,
  costStepName,
  costText,
  countText,
  isUnknown,
  tokensText,
  unpricedText,
} from "../lib/costs.ts";
import { moneyText } from "../../shared/costs.ts";
import {
  type AgentCost,
  type Cost,
  type TaskCosts as Costs,
} from "../../shared/schema/costs.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { BotTag } from "./BotTag.tsx";
import { useTaskCosts } from "./useCosts.ts";

export const estimate =
  "An estimate at the price of the API, to compare tasks. A subscription does not bill it.";

export const incomplete =
  "This total is not complete, because a price or a record is missing.";

// Common for old work, because its records are gone.
export const unread = "Ducky could not read what these agents used.";

export const deleted = "A bot that was deleted";

export function CostBot({ botId }: { botId?: string }) {
  const { data } = useDucky();
  if (!botId) return "No bot";
  const bot = data.bots?.find((b) => b.id === botId);
  return bot ? <BotTag bot={bot} /> : deleted;
}

// The models without a price in a cost, below what it says.
export function Unpriced({ cost }: { cost?: Cost }) {
  const lines = cost ? unpricedText(cost) : [];
  if (!lines.length) return null;
  return (
    <p className="muted">
      {lines.map((line) => (
        <span className="block" key={line}>
          {line}
        </span>
      ))}
    </p>
  );
}

// What the page says while it has no cost to show.
export function CostState({
  error,
  retry,
  what = "costs",
}: {
  error: Error | null;
  retry: () => void;
  what?: string;
}) {
  return error ? (
    <p role="alert">
      {error.message}{" "}
      <button className="inline-action" onClick={retry}>
        Retry
      </button>
    </p>
  ) : (
    <p className="muted">Reading the {what}…</p>
  );
}

function Amount({ cost }: { cost?: Cost }) {
  const { main, more } = costText(cost);
  return (
    <span className="cost-amount">
      <b>{main}</b>
      {more && <small>{more}</small>}
    </span>
  );
}

const startedText = (count: number) =>
  count > 0 && `Started ${count} other agent${count > 1 ? "s" : ""}`;

const AgentLine = ({
  agent: { botId, cost, models, started, steps, ...context },
}: {
  agent: AgentCost;
}) => {
  const work = [models.join(", "), startedText(started)].filter(Boolean);
  return (
    <li>
      <span>
        <CostBot botId={botId} />
        <small>{steps.map(costStepName).join(" · ")}</small>
        {work.length > 0 && <small>{work.join(" · ")}</small>}
        <small>{contextText(context)}</small>
        {isUnknown(cost) && <small>Ducky could not read its record.</small>}
        {cost &&
          unpricedText(cost).map((line) => <small key={line}>{line}</small>)}
      </span>
      <Amount cost={cost} />
    </li>
  );
};

const kinds = [
  ["input", "Input"],
  ["output", "Output"],
  ["cacheRead", "Cache read"],
  ["cacheWrite", "Cache written"],
] as const;

function TokenTable({ total, agents }: Costs) {
  const cells = ({ tokens }: Cost) =>
    kinds.map(([kind]) => <td key={kind}>{countText(tokens[kind])}</td>);
  return (
    <details>
      <summary>See the four kinds of tokens</summary>
      <table>
        <thead>
          <tr>
            <th scope="col">Agent</th>
            {kinds.map(([kind, name]) => (
              <th scope="col" key={kind}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {agents.map(({ agentId, botId, cost }) => (
            <tr key={agentId}>
              <th scope="row">
                <CostBot botId={botId} />
              </th>
              {cost && !isUnknown(cost) ? (
                cells(cost)
              ) : (
                <td colSpan={kinds.length}>Unknown</td>
              )}
            </tr>
          ))}
          <tr>
            <th scope="row">Total</th>
            {cells(total)}
          </tr>
        </tbody>
      </table>
    </details>
  );
}

function Costs({ total, agents }: Costs) {
  if (!agents.length)
    return (
      <p>
        No agent to count yet. Ducky counts the agents that it started for this
        task, or that got a message from it.
      </p>
    );
  return (
    <>
      <p className="cost-total">
        <b>
          {total.amount === undefined
            ? isUnknown(total)
              ? "Unknown"
              : tokensText(total)
            : moneyText(total.amount)}
        </b>
        {total.amount !== undefined && <span>{tokensText(total)}</span>}
      </p>
      {isUnknown(total) ? (
        <p className="muted">{unread}</p>
      ) : (
        <>
          {total.partial && <p className="waiting">{incomplete}</p>}
          <p className="muted">{estimate}</p>
          <Unpriced cost={total} />
        </>
      )}
      <ul aria-label="Cost of each agent">
        {agents.map((agent) => (
          <AgentLine key={agent.agentId} agent={agent} />
        ))}
      </ul>
      {!isUnknown(total) && <TokenTable total={total} agents={agents} />}
    </>
  );
}

// What a task cost, by agent. It stays after the agents and their worktrees are gone.
export function TaskCosts({
  project,
  task,
}: {
  project: DuckyProject;
  task: Task;
}) {
  const { data, error, refetch } = useTaskCosts(project.id, task.id);
  return (
    <section className="costs" aria-label="Cost">
      <h3>Cost</h3>
      {data && <Costs {...data} />}
      {(!data || error) && (
        <CostState error={error} retry={() => void refetch()} />
      )}
    </section>
  );
}
