import { allParts } from "../../../shared/schema/parts.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type ProfileId } from "../../../shared/schema/profiles.ts";
import { toResultCheck } from "../../../shared/results.ts";
import {
  type Fate,
  type Importance,
  type ResultCheck,
  type ResultFinding,
  type ResultPull,
  type Results,
  type ResultStep,
  type ResultWork,
} from "../../../shared/schema/results.ts";
import { project as clock } from "./alone.ts";
import { ago, commitId, days } from "./basics.ts";
import { reviewer, runs } from "./checks.ts";
import { modelOf, used, type Work as Costly } from "./costs.ts";
import { workCauses } from "./merges.ts";
import { bots as named, chief, gardener, project } from "./roadmaps.ts";

// What each bot brought to the plants, over some months. Nothing here is random, so that a
// proof can count on it.
const { repository, sourceId } = project;
const pullUrl = (number: number) =>
  `https://github.com/${repository}/pull/${number}`;

const bot = (name: string, more: Partial<Bot>): Bot => ({
  ...reviewer,
  ...{ id: crypto.randomUUID(), sourceId, name },
  ...more,
});

const robin = bot("Robin", { picture: "bird" });
const turtle = bot("Turtle", { picture: "turtle", kind: "architect" });
// It never found a real bug.
const rabbit = bot("Rabbit", { picture: "rabbit", kind: "documenter" });
// Nothing used this one.
const heron = bot("Heron", { picture: "fish", kind: "tester" });
const mole = bot("Mole", { picture: "rat", deleted: true });
// It found nothing, in just enough pull requests to be compared.
const squirrel = bot("Squirrel", { picture: "squirrel" });
// It lacks one pull request to be compared, and nobody could read what it used.
const panda = bot("Greenhouse panda", { picture: "panda" });
const botanist = named.find((b) => b.name === "Botanist")!;

export const bots = [robin, turtle, rabbit, heron, mole, squirrel, panda];

const minute = 60_000;
const later = (at: string, minutes: number) =>
  new Date(Date.parse(at) + minutes * minute).toISOString();

const no = { place: 0, ci: 0, you: 0 };

type Launch = {
  bot: Bot;
  use: ProfileId;
  pull: number;
  readyAt: string;
  // In minutes.
  waited?: { place: number; ci: number };
  worked: number;
};

const stepOf = (
  { bot, use, pull, readyAt, waited = { place: 0, ci: 0 }, worked }: Launch,
  more?: Partial<ResultStep>,
): ResultStep => {
  const startedAt = later(readyAt, waited.place + waited.ci);
  const model = modelOf[bot.settings.provider];
  return {
    ...{ id: crypto.randomUUID(), projectId: project.id, botId: bot.id },
    ...{ pull, use, readyAt, startedAt, end: "finished", asked: 0 },
    endedAt: later(startedAt, worked),
    ...{ account: bot.settings.account, provider: bot.settings.provider },
    ...{ model, instructions: "first" },
    waited: {
      ...{ place: waited.place * minute, ci: waited.ci * minute },
      you: 0,
    },
    ...(bot.comments && { findings: "known" }),
    cost: { known: used(model, worked / 30) },
    ...more,
  };
};

// One that never worked.
const without = (
  { id, projectId, botId, use, pull, readyAt }: ResultStep,
  end: "skipped" | "unstarted",
  reason: string,
  byLead = false,
): ResultStep => ({
  ...{ id, projectId, botId, use, pull, readyAt, end, reason },
  ...{ waited: no, asked: 0 },
  ...(byLead && { leftOut: true }),
});

// The Chief of Staff said this one, and a rule the next one.
const noStructure = "Only texts changed.";
const small = "only 6 lines changed, and it starts at 20";
const signedOut = "Choose a Claude account that is signed in.";

const values: Importance[] = [
  ...(["improvement", "bug", "none", "test"] as const),
  ...(["improvement", "bug", "improvement", "test"] as const),
];
const types = ["feat", "fix", "feat", "refactor", "test"] as const;

const isRabbit = (step?: ResultStep) => step?.botId === rabbit.id;
const worth = (step: ResultStep, value: Importance) =>
  isRabbit(step) && value === "bug" ? "improvement" : value;

const countOf = (step: ResultStep, place: number) =>
  step.botId === squirrel.id ? 0 : [1, 0, 2, 0, 1][place % 5];

type Work = {
  steps: ResultStep[];
  checks: ResultCheck[];
  findings: ResultFinding[];
  pull: ResultPull;
  work: ResultWork;
};

// The merged pull requests, the latest first: 25 in the last 30 days, 25 in the 30 days
// before, and some older ones.
const past = Array.from({ length: 57 }, (_, i): Work => {
  const number = 57 - i;
  const mergedAt = days(i < 50 ? 1 + i * 1.18 : 61 + (i - 50) * 6);
  const hours = (i < 25 ? 5 : 8) + (i % 9);
  const startedAt = later(mergedAt, -60 * hours);
  const readyAt = later(startedAt, 90);
  const launch = (bot: Bot, use: ProfileId, worked: number): Launch => ({
    ...{ bot, use, pull: number, readyAt, worked },
    waited: { place: i % 4, ci: 5 + (i % 6) },
  });
  // One of its comments does not say which bot wrote it.
  const unmarked = i % 11 === 2;
  // The first one of a pull request can be about the same problem as that of another bot.
  const reviewed = (
    [
      [
        i % 12 !== 5,
        launch(reviewer, "reviewer", 9 + (i % 7)),
        { instructions: i < 38 ? "second" : "first" },
      ],
      [
        i % 6 !== 4,
        launch(robin, "reviewer", 15 + (i % 9)),
        // Nobody could read what this one used.
        i === 9 ? { cost: {} } : i === 7 ? { end: "failed" } : {},
      ],
      [
        i % 3 === 0,
        launch(turtle, "architecture-reviewer", 21 + (i % 5)),
        // The owner started some of those that the Chief of Staff left out.
        i % 12 === 0 ? { leftOut: true } : {},
      ],
      [i % 4 === 1, launch(rabbit, "docs-reviewer", 6 + (i % 3)), {}],
      [i > 19 && i < 52, launch(mole, "reviewer", 26 + (i % 6)), {}],
      [i < 20, launch(squirrel, "reviewer", 4 + (i % 3)), {}],
      // Not in the last 7 days, so that the costs of a week are complete.
      [i > 5 && i < 25, launch(panda, "reviewer", 12 + (i % 5)), { cost: {} }],
    ] as [boolean, Launch, Partial<ResultStep>][]
  )
    .filter(([works]) => works)
    .map(([, launch, more]) =>
      stepOf(launch, {
        ...(unmarked && { findings: "unsure" }),
        ...more,
      }),
    );
  const left = [
    ...(i % 9 === 4
      ? [[turtle, "architecture-reviewer", "skipped", noStructure] as const]
      : []),
    ...(i % 4 === 3
      ? [[rabbit, "docs-reviewer", "skipped", small] as const]
      : []),
    ...(i === 14
      ? [[rabbit, "docs-reviewer", "unstarted", signedOut] as const]
      : []),
  ].map(([bot, use, end, reason]) =>
    without(stepOf(launch(bot, use, 1)), end, reason, reason === noStructure),
  );
  const fixedBy = commitId("f" + number);
  const findings = reviewed.flatMap((step, by) =>
    Array.from({ length: countOf(step, i + by) }, (_, j) => {
      const fate: Fate =
        step.botId === turtle.id && i % 2
          ? "unknown"
          : (i + by + j) % 17 === 3
            ? "refused"
            : "fixed";
      // The final check of this one gave no list.
      const judged = i % 13 !== 6;
      return {
        ...{ id: String(number * 100 + by * 10 + j), pull: number, fate },
        url: pullUrl(number) + "#discussion_r" + (number * 100 + by * 10 + j),
        stepId: unmarked && by === 0 ? undefined : step.id,
        at: step.endedAt!,
        ...(fate === "fixed" && { commit: fixedBy, lines: 6 + ((i * 5) % 37) }),
        // It found the older ones before it had parts.
        ...(step.botId === turtle.id &&
          i < 18 && { part: allParts[(i / 3 + j) % allParts.length] }),
        ...(judged && {
          importance: worth(step, values[(i * 3 + by * 2 + j) % values.length]),
          problem: `${number}-${by}-${j}`,
        }),
      } satisfies ResultFinding as ResultFinding;
    }),
  );
  const [first, second] = [0, 1].map((by) =>
    findings.find((f) => f.stepId === reviewed[by]?.id),
  );
  if (first?.problem && second && !isRabbit(reviewed[1]))
    Object.assign(second, {
      problem: first.problem,
      importance: first.importance,
    });
  const author = i % 2 ? botanist : gardener;
  const runId = crypto.randomUUID();
  // Their tasks are not listed any more.
  const taskId = `${repository}#${1000 + number}`;
  const place = { runId, taskId };
  const [cameBack, solved] = [i % 4 === 1, i % 6 === 2];
  // It asked much more in the days before.
  const asks = i % 5 === 3 || (i > 24 && i % 2 === 0);
  const changed = i % 9 === 4;
  // `before` is the number of minutes between a check and the merge.
  const answers: (Partial<ResultCheck> & { before: number })[] = [
    ...(cameBack
      ? [{ before: 75, answer: "back", alone: true, sent: true } as const]
      : []),
    // Its agent stopped without an answer, so another one started.
    ...(i === 6 ? [{ before: 50 }] : []),
    asks
      ? {
          ...{ before: 20, answer: "ask", merged: "you" },
          sent: changed || undefined,
        }
      : {
          ...{ before: 20, answer: "merge", alone: true },
          merged: i % 7 === 0 ? "you" : "ducky",
        },
  ];
  const checks = answers.map(({ before, ...more }): ResultCheck => ({
    ...{ id: crypto.randomUUID(), projectId: project.id, runId },
    ...{ botId: chief.id, at: later(mergedAt, -before), ...more },
  }));
  const fix = (use: ProfileId, before: number, step: "fix" | "conflicts") =>
    stepOf(
      {
        ...{ bot: author, use, pull: number, worked: 8 + (i % 9) },
        readyAt: later(mergedAt, -before),
      },
      { ...place, step },
    );
  return {
    checks,
    steps: [
      stepOf(
        {
          ...{ bot: author, use: "auto", pull: number, readyAt: startedAt },
          worked: 34 + ((i * 7) % 41),
        },
        { ...place, step: "code" },
      ),
      ...[...reviewed, ...left].map((step): ResultStep => ({
        ...step,
        ...place,
        step: "review",
      })),
      ...(findings.length ? [fix("findings-fixer", 120, "fix")] : []),
      ...(solved ? [fix("conflict-fixer", 95, "conflicts")] : []),
      ...checks.map(({ at, id }) =>
        stepOf(
          {
            ...{ bot: chief, use: "final-checker", pull: number },
            ...{ readyAt: at, worked: 5 + (i % 4) },
          },
          { id, ...place, step: "final" },
        ),
      ),
      ...(cameBack ? [fix("final-fixer", 60, "fix")] : []),
    ],
    findings,
    pull: {
      ...{ number, url: pullUrl(number), state: "merged", mergedAt },
      type: types[i % types.length],
      ...{ lines: 20 + ((i * 53) % 640), files: 1 + (i % 12) },
      failures: i % 7 === 2 ? 1 : 0,
    },
    work: {
      ...{ id: runId, projectId: project.id, taskId, pull: number, startedAt },
      ...{ sentBack: Number(cameBack), conflicts: Number(solved) },
      ...{ questions: Number(asks), changes: Number(changed) },
      asked: asks ? 12 * minute : 0,
      waited: {
        ...{ place: (i % 4) * minute, ci: (5 + (i % 6)) * minute },
        you: (35 + ((i * 17) % 160)) * minute,
      },
    },
  };
});

// What the reviewers found in the pull requests of the tasks on the page.
const recent = runs.map((run, i): Work => {
  const number = run.pull!.number;
  const base = { projectId: project.id, taskId: run.taskId, runId: run.id };
  const readyAt = ago(180 - i);
  const review = (bot: Bot, use: ProfileId, worked: number) =>
    stepOf(
      { ...{ bot, use, pull: number, readyAt, worked } },
      {
        ...{ ...base, step: "review" },
        instructions: bot === reviewer ? "second" : "first",
      },
    );
  const [bug, twin, design] = [
    review(reviewer, "reviewer", 11),
    review(robin, "reviewer", 17),
    review(turtle, "architecture-reviewer", 22),
  ];
  const finding = (
    n: number,
    step: ResultStep | undefined,
    more: Partial<ResultFinding>,
  ): ResultFinding => ({
    id: String(number * 100 + n),
    ...{ pull: number, stepId: step?.id, fate: "fixed" },
    url: pullUrl(number) + "#discussion_r" + (number * 100 + n),
    at: later(step?.endedAt ?? readyAt, n),
    ...more,
  });
  const commit = { commit: commitId("f" + number), lines: 34 };
  const found: Record<number, ResultFinding[]> = {
    99: [
      finding(1, bug, { importance: "bug", problem: "99-1", ...commit }),
      // The same problem, found by two bots.
      finding(2, twin, { importance: "bug", problem: "99-1", ...commit }),
      finding(3, bug, { importance: "test", problem: "99-3", ...commit }),
      // Nothing says who wrote this one.
      finding(4, undefined, {
        ...{ importance: "improvement", problem: "99-4", fate: "refused" },
      }),
      // In the text of a review, so it has no thread.
      finding(5, design, {
        part: "documentation",
        ...{ importance: "none", problem: "99-5", fate: "unknown" },
        url: pullUrl(number) + "#pullrequestreview-995",
      }),
      finding(6, twin, { fate: "closed" }),
    ],
    98: [
      finding(1, bug, { importance: "bug", problem: "98-1", ...commit }),
      finding(2, twin, { importance: "test", problem: "98-2", ...commit }),
    ],
    97: [finding(1, bug, { importance: "bug", problem: "97-1", ...commit })],
    96: [finding(1, twin, { fate: "open" })],
  };
  const question = number === 97 ? 38 : 0;
  return {
    checks: run.checks!.map((check) => ({
      ...{ ...toResultCheck(check), projectId: project.id, runId: run.id },
      botId: chief.id,
    })),
    steps: [
      stepOf(
        {
          ...{ bot: gardener, use: "auto", pull: number, worked: 24 },
          readyAt: ago(205),
        },
        { ...base, step: "code", asked: question * minute },
      ),
      ...[bug, twin, design],
    ],
    findings: found[number] ?? [],
    pull: {
      ...{ number, url: pullUrl(number), type: "feat", files: 4, lines: 180 },
      ...(number === 98
        ? { state: "merged", mergedAt: ago(69) }
        : { state: "open" }),
      failures: number === 97 ? 1 : 0,
    },
    work: {
      ...{ id: run.id, projectId: project.id, taskId: run.taskId },
      ...{ pull: number, startedAt: run.createdAt },
      sentBack: [96, 97].includes(number) ? 1 : 0,
      ...{ conflicts: 0, questions: question ? 1 : 0, changes: 0 },
      asked: question * minute,
      waited: {
        ...{ place: 2 * minute, ci: 9 * minute },
        you: (question || 25) * minute,
      },
    },
  };
});

const all = [...recent, ...past];

const recorded: Results = {
  since: days(118),
  repository,
  steps: all.flatMap((w) => w.steps),
  findings: all.flatMap((w) => w.findings),
  pulls: all.map((w) => w.pull),
  works: all.map((w) => w.work),
  checks: all.flatMap((w) => w.checks),
  // A pull request of the last days repairs what an earlier one broke.
  causes: [
    { projectId: project.id, item: { pull: 56 }, cause: 41, at: days(2) },
  ],
  workCauses: [],
};

// What these steps used, for the costs. Those of the tasks on the page have no task here,
// because the page has the agents of these tasks.
export const works: Costly[] = [
  ...recent.flatMap(({ steps }) =>
    steps
      .filter((s) => s.use !== "auto")
      .map((s) => ({ ...s, taskId: undefined })),
  ),
  ...past.flatMap(({ steps }) => steps),
].flatMap(({ botId, cost, id, model, projectId, startedAt, taskId, use }) =>
  startedAt
    ? {
        ...{ projectId, taskId, botId, model, step: use, at: startedAt },
        ...{ agentId: "demo-past-" + id, launch: id, cost: cost?.known },
      }
    : [],
);

// A project where nothing is recorded yet.
export const empty = (repository: string): Results => ({
  ...{ since: days(6), repository },
  ...{ steps: [], findings: [], pulls: [], works: [], checks: [], causes: [] },
  workCauses: [],
});

export const results: Record<string, Results> = {
  [project.id]: recorded,
  [clock.id]: { ...empty(clock.repository), workCauses },
};

// The pull requests that last changed the same lines, for any pull request of the demo.
export const suspected = [
  { number: 41, lines: 38 },
  { number: 33, lines: 12 },
  { number: 18, lines: 1 },
];
