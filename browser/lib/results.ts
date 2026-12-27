import { resultsOf, type BotResults } from "../../shared/results.ts";
import { type Cost } from "../../shared/schema/costs.ts";
import {
  type CausedItem,
  type ResultFinding,
  type Results,
  type ResultStep,
  type StepEnd,
} from "../../shared/schema/results.ts";
import { costText, moneyText } from "./costs.ts";

export const counted = (count: number, name: string) =>
  `${count} ${name}${count === 1 ? "" : "s"}`;

const minute = 60_000;

// A length of time in its two largest units, such as "3 h 20 min".
export function timeText(ms?: number) {
  if (ms === undefined) return "Unknown";
  if (ms > 0 && ms < minute) return "Under 1 min";
  const minutes = Math.round(ms / minute);
  const [days, hours, rest] = [
    Math.floor(minutes / 1440),
    Math.floor((minutes % 1440) / 60),
    minutes % 60,
  ];
  const parts = days
    ? [counted(days, "day"), hours && hours + " h"]
    : [hours && hours + " h", (rest || !hours) && rest + " min"];
  return parts.filter(Boolean).join(" ");
}

export function dayText(date: string, now = new Date()) {
  const at = new Date(date);
  return at.toLocaleDateString([], {
    ...{ day: "numeric", month: "short" },
    ...(at.getFullYear() !== now.getFullYear() && { year: "numeric" }),
  });
}

// A total that lacks a part is only the least that it can be.
const atLeast = ({ partial }: Cost, amount: number) =>
  (partial ? "At least " : "") + moneyText(amount);

export const amountText = (cost: Cost) =>
  cost.amount === undefined ? costText(cost).main : atLeast(cost, cost.amount);

export const perBugText = ({ cost, importance, perBug }: BotResults) =>
  !importance.bug.length
    ? "No real bug"
    : perBug === undefined
      ? "Unknown"
      : atLeast(cost, perBug);

const neverStarted = ({ end }: ResultStep) =>
  end === "skipped" || end === "unstarted";

// Why steps of a bot did not start, the most frequent reason first. `resultsOf` counts
// them, so that the same steps count as in the total.
export function reasonsOf(
  results: Results,
  botId: string,
  options: Parameters<typeof resultsOf>[2],
): { end: StepEnd; reason: string; count: number }[] {
  const left = results.steps.filter(
    (s) => s.botId === botId && neverStarted(s),
  );
  return [...Map.groupBy(left, (s) => s.end + " " + s.reason).values()]
    .map(([{ end, reason }]) => {
      const steps = results.steps.filter(
        (s) => !neverStarted(s) || (s.end === end && s.reason === reason),
      );
      const { ends } = resultsOf({ ...results, steps }, botId, options);
      return {
        ...{ end: end!, reason: reason ?? "No reason is known" },
        count: ends[end!],
      };
    })
    .filter(({ count }) => count > 0)
    .sort((a, b) => b.count - a.count);
}

// The findings about each problem, the first one first. One that nobody compared is alone.
export const problemsIn = (findings: ResultFinding[]): ResultFinding[][] => [
  ...Map.groupBy(
    [...findings].sort((a, b) => (a.at < b.at ? -1 : 1)),
    (f) => f.pull + " " + (f.problem ?? f.id),
  ).values(),
];

// What is known of the commit that fixes a finding.
export function fixText(
  { commit, id, lines }: ResultFinding,
  findings: ResultFinding[],
) {
  if (!commit) return;
  const others = findings.filter(
    (f) => f.commit === commit && f.id !== id,
  ).length;
  return [
    lines === undefined ? undefined : counted(lines, "line") + " changed",
    others
      ? `The same commit fixes ${counted(others, "other finding")}`
      : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}

const isSame = (a: CausedItem, b: CausedItem) =>
  "taskId" in a
    ? "taskId" in b && a.taskId === b.taskId
    : "pull" in b && a.pull === b.pull;

// What the owner said about any of these, which are the same work.
export const causeOf = ({ causes }: Results, items: CausedItem[]) =>
  causes.find((c) => items.some((item) => isSame(item, c.item)));

export const pullLink = ({ repository }: Results, number: number) =>
  `https://github.com/${repository}/pull/${number}`;
