import { useMemo } from "react";
import { coversLast, numbersOf } from "../../shared/results.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { isUnknown } from "../lib/costs.ts";
import {
  amountText,
  costChange,
  dayText,
  eachChange,
  eachText,
  mainText,
  resultNames,
  unused,
} from "../lib/results.ts";
import { Fact, ResultState } from "./Results.tsx";
import { estimate, incomplete, Unpriced, unread } from "./TaskCosts.tsx";
import { useProjectCosts } from "./useCosts.ts";
import { useResults } from "./useResults.ts";

// What each bot of a project cost and brought. The list and the details of a bot read it,
// and the costs are those of the tab Results.
export function useBotNumbers(projectId: string) {
  const results = useResults(projectId);
  const costs = useProjectCosts(projectId);
  const read =
    results.data && costs.data
      ? { results: results.data, costs: costs.data }
      : undefined;
  const error = results.error ?? costs.error;
  // The list sorts with it and shows it twice, so each bot is added up once.
  const known = useMemo(
    () => new Map<Bot, ReturnType<typeof numbersOf>>(),
    [projectId, results.data, costs.data],
  );
  return {
    since: results.data?.since,
    // Whether Ducky recorded the results of all these days.
    isWhole: !results.data || coversLast(results.data, 30),
    // Undefined until both are read, and null for a bot that did not work.
    of(bot: Bot) {
      if (!read) return;
      if (!known.has(bot)) known.set(bot, numbersOf(bot, projectId, read));
      return known.get(bot) ?? null;
    },
    state: (!read || error) && (
      <ResultState
        error={error}
        retry={() => {
          if (results.error) void results.refetch();
          if (costs.error) void costs.refetch();
        }}
      />
    ),
  };
}

export type BotNumbers = ReturnType<typeof useBotNumbers>;

export const forEach =
  "The cost for each result has only the steps that led to it.";

// The two parts of the line of a bot.
export function BotCost({ bot, numbers }: { bot: Bot; numbers: BotNumbers }) {
  const own = numbers.of(bot);
  if (own === undefined) return null;
  return (
    <strong className="bot-cost">{own ? amountText(own.cost) : unused}</strong>
  );
}

export function BotResult({ bot, numbers }: { bot: Bot; numbers: BotNumbers }) {
  const own = numbers.of(bot);
  if (!own) return null;
  const { main } = own;
  return (
    <small className="block bot-result">
      {mainText(main)}
      {/* The line of a Chief of Staff has its decisions instead. */}
      {main.each && main.kind !== "check" && (
        <> · {eachText(main.each)} for each</>
      )}
    </small>
  );
}

// What starts the details of a bot.
export function BotSummary({
  bot,
  projectId,
  showAll,
}: {
  bot: Bot;
  projectId: string;
  showAll: () => void;
}) {
  const numbers = useBotNumbers(projectId);
  const own = numbers.of(bot);
  return (
    <section className="bot-summary" aria-label="Last 30 days">
      <h3>Last 30 days</h3>
      {own === null && <p>{unused}</p>}
      {own && (
        <>
          <dl className="facts">
            <Fact name="Cost" note={costChange(own)}>
              {amountText(own.cost)}
            </Fact>
            <Fact
              name={"Cost for each " + resultNames[own.main.kind]}
              note={own.main.each && eachChange(own, numbers.since!)}
            >
              {own.main.each ? eachText(own.main.each) : "None yet"}
            </Fact>
          </dl>
          <p>{mainText(own.main)}</p>
          <p className="muted">
            {isUnknown(own.cost)
              ? unread
              : (own.cost?.partial ? incomplete + " " : "") + estimate}{" "}
            {forEach} Ducky counts the results since {dayText(numbers.since!)}.
            “Before” is the 30 days before.
          </p>
          <Unpriced cost={own.cost} />
        </>
      )}
      {numbers.state}
      <button className="secondary" onClick={showAll}>
        See all results
      </button>
    </section>
  );
}
