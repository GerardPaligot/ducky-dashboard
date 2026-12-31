import { pullAt } from "../../shared/links.ts";
import {
  costOfBot,
  enoughPulls,
  isEnough,
  notEnough,
  problemOf,
  regroup,
  type BotNumbers,
  type BotResults,
  type Each,
  type MainResult,
  type ResultDays,
} from "../../shared/results.ts";
import { type Cost, type ProjectCosts } from "../../shared/schema/costs.ts";
import { type CausedItem } from "../../shared/schema/merge-days.ts";
import {
  type ResultFinding,
  type Results,
  type ResultsRequest,
  type ResultStep,
} from "../../shared/schema/results.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { taskName } from "../../shared/tasks.ts";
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
const atLeast = ({ partial }: Each, amount: number) =>
  (partial ? "At least " : "") + moneyText(amount);

export function amountText(cost?: Cost) {
  if (cost?.amount !== undefined) return atLeast(cost, cost.amount);
  const { main, more } = costText(cost);
  return more ? `${main}, no known price` : main;
}

// What a bot cost in some days, as in all the other places. `isUsed` when it worked then.
export function botCostText(
  { data, error }: { data?: ProjectCosts; error: Error | null },
  { botId, days, isUsed }: { botId: string; days: ResultDays; isUsed: boolean },
) {
  if (!data) return error ? "Unknown" : "Reading…";
  const cost = costOfBot(data, botId, days);
  return cost || isUsed ? amountText(cost) : unused;
}

export const unused = "Not used";

export const eachText = (each: Each) =>
  each.amount === undefined ? "Unknown" : atLeast(each, each.amount);

export const perBugText = ({ cost, importance, perBug }: BotResults) =>
  !importance.bug.length
    ? "No real bug"
    : perBug === undefined
      ? "Unknown"
      : atLeast(cost, perBug);

// Why these steps did not start, the most frequent reason first.
export const reasonsOf = (left: ResultStep[]) =>
  [...Map.groupBy(left, (s) => s.end + " " + s.reason).values()]
    .map((steps) => ({
      end: steps[0].end!,
      reason: steps[0].reason ?? "No reason is known",
      count: steps.length,
    }))
    .sort((a, b) => b.count - a.count);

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

// The name of a task on the page, also of one that no list has any more.
export const titleOf = (
  { tasks, workflows }: Pick<Snapshot, "tasks" | "workflows">,
  taskId: string,
) =>
  tasks.find((t) => t.id === taskId)?.title ??
  workflows?.runs.find((r) => r.taskId === taskId)?.title ??
  taskName(taskId);

export const pullLink = ({ repository }: Results, number: number) =>
  pullAt(repository, number);

// What one of its results is.
export const resultNames: Record<MainResult["kind"], string> = {
  code: "merged pull request",
  review: "real bug",
  check: "final check",
  other: "time that it worked",
};

const some = (count: number, name: string) =>
  count ? counted(count, name) : [];

// The main result of a bot in one line.
export function mainText(main: MainResult): string {
  switch (main.kind) {
    case "code":
      return main.count
        ? counted(main.count, resultNames.code)
        : "No merged pull request";
    case "review": {
      const { bugs, count, improvements, tests, unjudged } = main;
      if (!count)
        return bugs ? counted(bugs, resultNames.review) : "No finished review";
      const found = `${bugs ? counted(bugs, resultNames.review) : "No real bug"} in ${counted(count, "reviewed pull request")}`;
      if (bugs) return found;
      return [
        found,
        some(improvements, "small improvement"),
        some(tests, "missing test"),
        unjudged ? unjudged + " not judged" : [],
      ]
        .flat()
        .join(" · ");
    }
    case "check":
      return main.count
        ? `${counted(main.count, resultNames.check)}, ${main.alone} decided alone`
        : "No final check";
    case "other":
      return main.count ? "Worked " + counted(main.count, "time") : "At work";
  }
}

const counts: typeof resultNames = {
  code: "merged pull requests",
  review: "reviewed pull requests",
  check: "final checks",
  other: "times of work",
};

// How much a number changed, in the unit that the page shows. Two numbers that look the
// same are the same.
export function changeText(
  now: number,
  before: number,
  textOf: (size: number) => string,
  unit = 1,
) {
  const [a, b] = [now, before].map((n) => Math.round(n / unit));
  if (a === b) return "The same as before";
  return `${textOf(Math.abs(a - b) * unit)} ${a > b ? "more" : "less"} than before`;
}

const cent = 0.01;

type Amount = Each | undefined;

const isWhole = (each: Amount): each is { amount: number } =>
  each?.amount !== undefined && !each.partial;

// Undefined when one of them is unknown or not complete.
export const moneyChange = (now: Amount, before: Amount) =>
  isWhole(now) && isWhole(before)
    ? changeText(now.amount, before.amount, moneyText, cent)
    : undefined;

export const notWhole = "No comparison, because a cost is not complete.";

const month = "the 30 days before";

// How the cost of a bot changed, or why nobody can say it.
export function costChange({ before, cost }: BotNumbers) {
  if (!before.cost) return `Ducky knows no work of it in ${month}.`;
  return moneyChange(cost, before.cost) ?? notWhole;
}

export function eachChange({ before, main }: BotNumbers, since: string) {
  if (!before.main)
    return `No comparison, because Ducky counts since ${dayText(since)}.`;
  if (![main, before.main].every((m) => isEnough(m.count)))
    return `${notEnough}. A comparison needs ${enoughPulls} ${counts[main.kind]} in these 30 days and in ${month}.`;
  if (!before.main.each) return `None in ${month}.`;
  return moneyChange(main.each, before.main.each) ?? notWhole;
}

// The results with what the owner says. The same ones when they do not have this finding.
export function withVerdict(old: Results, request: ResultsRequest): Results {
  if (request.type === "cause") {
    const { cause, item } = request;
    const current = causeOf(old, [item]);
    return {
      ...old,
      causes: [
        ...old.causes.filter((c) => c !== current),
        ...(cause
          ? [
              {
                projectId: request.projectId,
                item,
                cause,
                at: new Date().toISOString(),
              },
            ]
          : []),
      ],
    };
  }
  if (request.type === "cause-work") {
    const { cause, item, projectId } = request;
    const at = new Date().toISOString();
    return {
      ...old,
      workCauses: [
        ...old.workCauses.filter((c) => c.item.taskId !== item.taskId),
        ...(cause ? [{ projectId, item, cause, at }] : []),
      ],
    };
  }
  const find = (id?: string) =>
    old.findings.find((f) => f.pull === request.pull && f.id === id);
  const finding = find(request.id);
  if (!finding) return old;
  const all = old.findings.filter((f) => f.pull === request.pull);
  const target = find(request.type === "group" ? request.with : undefined);
  const chosen = new Map(
    (request.type === "judge"
      ? problemOf(all, finding).map(({ id, problem }) => ({
          ...{ id, problem, importance: request.importance },
        }))
      : regroup(all, finding, target)
    ).map((f) => [f.id, f]),
  );
  return {
    ...old,
    findings: old.findings.map((f) =>
      f.pull === request.pull && chosen.has(f.id)
        ? { ...f, ...chosen.get(f.id), byYou: true }
        : f,
    ),
  };
}
