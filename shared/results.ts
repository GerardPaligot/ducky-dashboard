// What a bot brought, from the facts of `schema/results.ts`. The page, the demo and the
// export share this, so a number is the same everywhere.
import { addCosts } from "./costs.ts";
import { type Cost } from "./schema/costs.ts";
import { canPost, profileOf } from "./schema/profiles.ts";
import {
  changeType,
  fate,
  importance,
  type ChangeType,
  type Fate,
  type Importance,
  type ResultCause,
  type ResultFinding,
  type Results,
  type ResultStep,
  type ResultWork,
  type StepEnd,
  type Waits,
} from "./schema/results.ts";

// Below this many pull requests, a comparison would say nothing. A choice, not a proof.
export const enoughPulls = 20;

export const notEnough = "Not enough data";

export const isEnough = (pulls: number) => pulls >= enoughPulls;

export const importanceNames: Record<Importance, string> = {
  bug: "Real bug",
  test: "Missing test",
  improvement: "Small improvement",
  none: "No value",
};

export const unjudged = "Not judged";

export const fateNames: Record<Fate, string> = {
  fixed: "Fixed",
  refused: "Refused",
  open: "Left open",
  closed: "Closed without an answer",
  unknown: "Not known, because it has no thread",
};

export const endNames: Record<StepEnd, string> = {
  finished: "Finished",
  failed: "Failed",
  stopped: "Stopped",
  unsure: "Not known",
  skipped: "Skipped",
  unstarted: "Did not start",
};

// Without a number, everything.
export const resultPeriods = [30, 90, undefined] as const;

export type ResultDays = (typeof resultPeriods)[number];

const day = 86_400_000;

type Span = { from: number; to: number };

const spanOf = (days: ResultDays, now: number): Span => ({
  from: days ? now - days * day : -Infinity,
  to: Infinity,
});

const isIn = ({ from, to }: Span, time?: string) =>
  !!time && Date.parse(time) >= from && Date.parse(time) < to;

export function median(values: number[]): number | undefined {
  if (!values.length) return;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

const sumOf = ({ place, ci, you }: Waits) => place + ci + you;

// How long its agent worked. Its questions do not count.
export const workedFor = ({ asked, endedAt, startedAt }: ResultStep) =>
  startedAt && endedAt
    ? Math.max(0, Date.parse(endedAt) - Date.parse(startedAt) - asked)
    : undefined;

export const isReview = ({ use }: Pick<ResultStep, "use">) =>
  !!profileOf(use).review;

const hasStarted = ({ startedAt }: ResultStep) => !!startedAt;

const unique = <T>(values: (T | undefined)[]) => [
  ...new Set(values.filter((v) => v !== undefined)),
];

const counts = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((key) => [key, []])) as unknown as Record<
    K,
    ResultFinding[]
  >;

export type BotResults = {
  // The pull requests of its steps that ended well, or that nobody can tell about.
  pulls: number[];
  // Of those that it reviewed: without any finding, and where nobody can tell.
  clean: number[];
  unsure: number[];
  importance: Record<Importance, ResultFinding[]>;
  unjudged: ResultFinding[];
  // No other bot found the problem. Only among the findings that somebody judged.
  only: ResultFinding[];
  fates: Record<Fate, ResultFinding[]>;
  // How its steps ended, also those that did not start.
  ends: Record<StepEnd, number>;
  // Those that did not start.
  left: ResultStep[];
  // The median, in milliseconds.
  worked?: number;
  waited?: number;
  cost: Cost;
  // Absent without a real bug, or without a known price.
  perBug?: number;
  // The problems of these days that a pull request which it reviewed caused, whenever it
  // reviewed it.
  causes: ResultCause[];
};

// Who wrote each finding. Undefined when Ducky does not know.
export const authorOf = (
  { stepId }: ResultFinding,
  steps: Map<string, ResultStep>,
) => (stepId ? steps.get(stepId)?.botId : undefined);

export const stepsById = ({ steps }: Pick<Results, "steps">) =>
  new Map(steps.map((s) => [s.id, s]));

function fatesOf(findings: ResultFinding[]) {
  const fates = counts(fate.options);
  for (const finding of findings) fates[finding.fate].push(finding);
  return fates;
}

// What one bot brought. For a bot that reviews, only its reviews count, so that its cost is
// the cost of its findings.
export function resultsOf(
  results: Results,
  botId: string,
  {
    days,
    instructions,
    now = Date.now(),
  }: { days?: ResultDays; instructions?: string; now?: number } = {},
): BotResults {
  const span = spanOf(days, now);
  const all = stepsById(results);
  const own = results.steps.filter((s) => s.botId === botId);
  const reviews = own.some((s) => canPost(s.use));
  const ever = own.filter(
    (s) =>
      (!reviews || isReview(s)) &&
      (!instructions || s.instructions === instructions),
  );
  const steps = ever.filter((s) => isIn(span, s.startedAt ?? s.readyAt));
  const ids = new Set(steps.map((s) => s.id));
  const findings = results.findings.filter((f) => ids.has(f.stepId ?? ""));
  const found = new Set(findings.map((f) => f.pull));
  // One that failed or was stopped can have found nothing because of that.
  const isDone = ({ end }: ResultStep) =>
    end === "finished" || end === "unsure";
  const done = steps.filter(isDone);
  const pulls = unique(done.map((s) => s.pull));
  // A problem shows long after the review of what caused it.
  const read = new Set(ever.filter(isDone).map((s) => s.pull));
  const quiet = pulls.filter((n) => reviews && !found.has(n));
  const isKnown = (pull: number) =>
    done
      .filter((s) => s.pull === pull)
      .every((s) => s.end === "finished" && s.findings === "known");
  const byImportance = counts(importance.options);
  const fates = fatesOf(findings);
  for (const finding of findings)
    if (finding.importance) byImportance[finding.importance].push(finding);
  const ends = {
    ...{ finished: 0, failed: 0, stopped: 0 },
    ...{ unsure: 0, skipped: 0, unstarted: 0 },
  };
  for (const { end } of steps) if (end) ends[end]++;
  const started = steps.filter(hasStarted);
  const cost = addCosts(started.map((s) => s.cost?.known));
  const bugs = new Set(byImportance.bug.map((f) => f.problem ?? f.id)).size;
  return {
    ...{ pulls, fates, ends, cost },
    left: steps.filter((s) => s.end === "skipped" || s.end === "unstarted"),
    clean: quiet.filter(isKnown),
    unsure: quiet.filter((n) => !isKnown(n)),
    importance: byImportance,
    unjudged: findings.filter((f) => !f.importance),
    only: findings.filter((f) => isOnly(f, results, all)),
    worked: median(started.flatMap((s) => workedFor(s) ?? [])),
    waited: median(started.map((s) => sumOf(s.waited))),
    perBug: bugs && cost.amount !== undefined ? cost.amount / bugs : undefined,
    causes: reviews
      ? results.causes.filter(
          ({ at, cause }) => isIn(span, at) && read.has(cause),
        )
      : [],
  };
}

// Whether no other bot reported the problem of this finding. Nobody knows it before the
// findings are compared.
function isOnly(
  finding: ResultFinding,
  { findings }: Results,
  steps: Map<string, ResultStep>,
) {
  if (!finding.problem) return false;
  const bot = authorOf(finding, steps);
  return findings
    .filter((f) => f.pull === finding.pull && f.problem === finding.problem)
    .every((f) => authorOf(f, steps) === bot);
}

type Grouped = Pick<ResultFinding, "id" | "importance" | "problem"> & {
  // Its own bot did the final check, so only the owner says what it is worth.
  byItself?: boolean;
};

// The findings about the same problem as this one, with it.
export const problemOf = <F extends Grouped>(findings: F[], finding: F) =>
  findings.filter(
    (f) => f === finding || (f.problem && f.problem === finding.problem),
  );

// The number of a comment grows with time. A finding of a review in Ducky has no number.
const numberOf = (id: string) => (id.includes("-") ? Infinity : parseFloat(id));

// The name of a problem: its oldest finding.
export const firstOf = (ids: string[]) =>
  ids.toSorted((a, b) => numberOf(a) - numberOf(b) || (a < b ? -1 : 1))[0];

// What the choice of the owner changes when a finding goes to the problem of `target`, or
// to one of its own. All of them are in one pull request.
export function regroup<F extends Grouped>(
  findings: F[],
  finding: F,
  target?: F,
): (Grouped & { problem: string })[] {
  const old = problemOf(findings, finding);
  if (target && old.includes(target)) return [];
  const joined = target ? problemOf(findings, target) : [];
  // A problem that nobody judged takes the importance of what comes to it.
  const importance =
    joined.find((f) => f.importance)?.importance ?? finding.importance;
  // A move alone does not judge what waits for the owner.
  const waits = (f: F) => f.byItself && !f.importance;
  const together = (group: Grouped[]) =>
    group.map(({ id, importance }) => ({
      ...{ id, importance, problem: firstOf(group.map((f) => f.id)) },
    }));
  return [
    ...together(old.filter((f) => f !== finding)),
    ...together([
      ...joined.map((f) =>
        waits(f) ? f : { ...f, importance: f.importance ?? importance },
      ),
      waits(finding) ? finding : { ...finding, importance },
    ]),
  ];
}

// A task, with the pull requests that the page knows for it. Or only pull requests, or what
// the numbers of the last days need.
export type About =
  { taskId?: string; pulls: number[] } | { days: NonNullable<ResultDays> };

// What an address asks for. Undefined for the whole project.
export function aboutIn(query: URLSearchParams): About | undefined {
  const days = resultPeriods.find((d) => String(d) === query.get("days"));
  if (days) return { days };
  const taskId = query.get("task") ?? undefined;
  const pulls = query.get("pulls") ?? undefined;
  if (taskId === undefined && pulls === undefined) return;
  return {
    taskId,
    pulls: (pulls ?? "").split(",").filter(Boolean).map(Number),
  };
}

type Recorded = {
  taskId?: string;
  pull?: number;
  startedAt?: string;
  readyAt?: string;
};

// Tells which steps, tasks and pull requests are about it, also through what Ducky
// recorded. `found` says when each pull request got a comment.
export function isAbout(
  about: About,
  recorded: Recorded[],
  found: { pull: number; at: string }[],
  now = Date.now(),
) {
  if ("days" in about) {
    const span = spanOf(about.days, now);
    const isNew = ({ readyAt, startedAt }: Recorded) =>
      isIn(span, startedAt ?? readyAt);
    // With their older steps, so that each comment keeps its author.
    const pulls = new Set([
      ...recorded.filter(isNew).map((r) => r.pull),
      ...found.filter((f) => isIn(span, f.at)).map((f) => f.pull),
    ]);
    return (item: Recorded) =>
      (!!item.pull && pulls.has(item.pull)) || isNew(item);
  }
  const { pulls, taskId } = about;
  const all = new Set(pulls);
  if (taskId)
    for (const { pull, taskId: other } of recorded)
      if (pull && other === taskId) all.add(pull);
  return (item: Recorded) =>
    (!!taskId && item.taskId === taskId) || (!!item.pull && all.has(item.pull));
}

// The bots that reviewed, the one with the most pull requests first.
export const reviewersIn = (results: Results) => {
  const steps = results.steps.filter((s) => canPost(s.use));
  const pulls = Map.groupBy(steps, (s) => s.botId);
  return [...pulls]
    .flatMap(([botId, own]) =>
      botId ? [{ botId, pulls: unique(own.map((s) => s.pull)).length }] : [],
    )
    .sort((a, b) => b.pulls - a.pulls)
    .map(({ botId }) => botId);
};

// The findings whose bot nobody knows.
export const orphansIn = (
  results: Results,
  days?: ResultDays,
  now = Date.now(),
) => results.findings.filter((f) => !f.stepId && isIn(spanOf(days, now), f.at));

// What each reviewer brought in these days, and the comments that no known bot wrote. Also
// those of an agent that no bot started, so that nothing is missing from the sum.
export function broughtIn(
  results: Results,
  { days = 30, now = Date.now() }: { days?: ResultDays; now?: number } = {},
) {
  const steps = stepsById(results);
  const unknown = results.findings.filter(
    (f) => !authorOf(f, steps) && isIn(spanOf(days, now), f.at),
  );
  return {
    reviewers: reviewersIn(results).flatMap((botId) => {
      const { fates, pulls } = resultsOf(results, botId, { days, now });
      const comments = fate.options.flatMap((id) => fates[id]);
      return pulls.length || comments.length
        ? [{ botId, comments, fates, pulls }]
        : [];
    }),
    unknown: { comments: unknown, fates: fatesOf(unknown) },
  };
}

// The instructions that a bot had, the latest first, and since when. With them, the results
// before and after a change can be compared.
export function versionsOf({ steps }: Results, botId: string) {
  const own = steps.filter(
    (s) => s.botId === botId && s.instructions && s.startedAt,
  );
  return [...Map.groupBy(own, (s) => s.instructions!)]
    .map(([instructions, steps]) => ({
      instructions,
      since: steps.map((s) => s.startedAt!).sort()[0],
    }))
    .sort((a, b) => (a.since < b.since ? 1 : -1));
}

export type ProjectResults = {
  // The merged pull requests.
  pulls: number;
  // The medians, in milliseconds.
  toMerge?: number;
  forYou?: number;
  // How many went to the merge without a return, and how many problems came after one.
  straight: number;
  problems: number;
};

const cameBack = ({ changes, sentBack }: ResultWork) => changes + sentBack > 0;

function projectIn(
  { causes, pulls, works }: Results,
  projectId: string,
  span: Span,
): ProjectResults {
  const merged = new Map(
    pulls.flatMap((p) =>
      p.state === "merged" && isIn(span, p.mergedAt)
        ? [[p.number, Date.parse(p.mergedAt!)] as const]
        : [],
    ),
  );
  const done = works.filter(
    (w) => w.projectId === projectId && merged.has(w.pull ?? 0),
  );
  return {
    pulls: done.length,
    toMerge: median(
      done.map((w) => merged.get(w.pull!)! - Date.parse(w.startedAt)),
    ),
    forYou: median(done.map((w) => w.waited.you)),
    straight: done.filter((w) => !cameBack(w)).length,
    problems: causes.filter(
      (c) => c.projectId === projectId && isIn(span, c.at),
    ).length,
  };
}

// How the work of a project went in the last days, and in as many days before them.
export function projectResults(
  results: Results,
  projectId: string,
  days = 30,
  now = Date.now(),
) {
  const from = now - days * day;
  const start = from - days * day;
  return {
    now: projectIn(results, projectId, { from, to: Infinity }),
    // Absent when Ducky did not record all of these days.
    before:
      Date.parse(results.since) <= start
        ? projectIn(results, projectId, { from: start, to: from })
        : undefined,
  };
}

const typed = /^(\w+)(\([^)]*\))?!?:/;

export const typeOf = (title: string): ChangeType =>
  changeType.catch("other").parse(title.match(typed)?.[1]?.toLowerCase());

// Whether a title says that something was broken.
export const repairsSomething = (title: string) =>
  ["fix", "revert"].includes(typeOf(title)) ||
  /\b(bugs?|crash(es)?|regressions?|broken|fix(es|ed)?)\b/i.test(title);

const columns = [
  ...["record", "id", "bot", "use", "task", "pull", "started", "ended"],
  ...["end", "reason", "worked_ms", "waited_place_ms", "waited_ci_ms"],
  ...["waited_you_ms", "asked_ms", "model", "reasoning", "account"],
  ...["instructions", "findings", "input_tokens", "output_tokens"],
  ...["cache_read_tokens", "cache_write_tokens", "cost_usd", "result"],
  ...["commit", "lines", "files", "importance", "problem", "by_you", "type"],
  ...["ci_failures", "sent_back", "conflicts", "questions", "changes"],
  "caused_by",
] as const;

type Row = Partial<Record<(typeof columns)[number], string | number>>;

// A sheet runs a cell that starts with one of these.
const cell = (value: string | number = "") => {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

// One line for each step, finding, pull request, task and problem. `nameOf` gives the name
// of a bot.
export function toCsv(
  results: Results,
  nameOf: (botId: string) => string | undefined,
): string {
  const steps = stepsById(results);
  const bot = (id?: string) => (id ? (nameOf(id) ?? id) : "Unknown");
  const waits = ({ place, ci, you }: Waits): Row => ({
    ...{ waited_place_ms: place, waited_ci_ms: ci, waited_you_ms: you },
  });
  const rows: Row[] = [
    ...results.steps.map((s): Row => {
      const { amount, tokens } = s.cost?.known ?? {};
      return {
        ...{ record: "step", id: s.id, use: s.use, task: s.taskId },
        ...{ bot: s.botId ? bot(s.botId) : "", pull: s.pull },
        ...{ started: s.startedAt, ended: s.endedAt, end: s.end },
        ...{ reason: s.reason, worked_ms: workedFor(s), asked_ms: s.asked },
        ...waits(s.waited),
        ...{ model: s.model, reasoning: s.reasoning, account: s.account },
        ...{ instructions: s.instructions, findings: s.findings },
        ...{ input_tokens: tokens?.input, output_tokens: tokens?.output },
        cache_read_tokens: tokens?.cacheRead,
        cache_write_tokens: tokens?.cacheWrite,
        cost_usd: amount,
      };
    }),
    ...results.findings.map((f): Row => ({
      ...{ record: "finding", id: f.id, bot: bot(authorOf(f, steps)) },
      ...{ pull: f.pull, started: f.at, result: f.fate, commit: f.commit },
      ...{ lines: f.lines, importance: f.importance, problem: f.problem },
      by_you: f.byYou && "yes",
    })),
    ...results.pulls.map((p): Row => ({
      ...{ record: "pull", id: p.url, pull: p.number, ended: p.mergedAt },
      ...{ end: p.state, type: p.type, lines: p.lines, files: p.files },
      ci_failures: p.failures,
    })),
    ...results.works.map((w): Row => ({
      ...{ record: "task", id: w.id, task: w.taskId, pull: w.pull },
      ...{ started: w.startedAt, ...waits(w.waited) },
      ...{ sent_back: w.sentBack, conflicts: w.conflicts },
      ...{ questions: w.questions, asked_ms: w.asked, changes: w.changes },
    })),
    ...results.causes.map(({ at, cause, item }): Row => ({
      ...{ record: "problem", started: at, caused_by: cause },
      ...("taskId" in item ? { task: item.taskId } : { pull: item.pull }),
    })),
  ];
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((c) => cell(row[c])).join(",")),
  ].join("\r\n");
}
