import { checkLaunches } from "../../../shared/final.ts";
import { agentName } from "../../../shared/names.ts";
import { type Activity } from "../../../shared/schema/activity.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import {
  type Check,
  type CheckEvent,
  type Merging,
} from "../../../shared/schema/checks.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { onPull, type ReviewPlace } from "../../../shared/schema/local.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import {
  type RunState,
  type ShownRun,
  type Workflow,
} from "../../../shared/schema/workflows.ts";
import { talkJob } from "../../../shared/talks.ts";
import { runItem } from "../../../shared/workflows-words.ts";
import { ago, commitId, days } from "./basics.ts";
import { withReports } from "./reports.ts";
import { chief, gardener, project, pullOf, source, task } from "./roadmaps.ts";

// The final checks of the plants, where Ducky merges after the answer "Merge".
// The account of the reviewer is almost used, as `quotas.ts` says.
export const reviewer: Bot = {
  ...{ id: crypto.randomUUID(), sourceId: source.id, name: "Beetle" },
  ...{ picture: "bug", kind: "reviewer", instructions: "", comments: true },
  settings: {
    orchestrator: "paseo",
    account: "claude-personal",
    provider: "claude",
  },
};

// It checks the tests of one task. Its account has room, so it can start at once.
export const checker: Bot = {
  ...{ ...reviewer, id: crypto.randomUUID(), name: "Weevil" },
  ...{ picture: "rat", kind: "tester", settings: gardener.settings },
};

export const bots = [reviewer, checker];

const result = { open: 0, fixed: true as const };

export const answered = (
  minutes: number,
  commit: string,
  answer: Omit<NonNullable<Check["answer"]>, "at">,
  ...events: CheckEvent[]
): Check => ({
  requestId: crypto.randomUUID(),
  ...{ head: commitId(commit), base: "main", at: ago(minutes + 6) },
  answer: { ...answer, at: ago(minutes) },
  events,
});

export const toAuthor = (minutes: number): CheckEvent => ({
  ...{ kind: "sent", at: ago(minutes), to: "author" },
  requestId: crypto.randomUUID(),
});

// The task whose final checks are messages in a conversation.
export const talked = 3;
export const talkId = crypto.randomUUID();

// What the owner asked for there.
export const asked = {
  ...{ kind: "again", at: ago(32), talk: true },
  text: "The owner accepts the room that was chosen first.\nLook at a plant without a room too.",
} satisfies CheckEvent;

// The launch of the reviewer that a check asked for a proof.
const askedReviewer = crypto.randomUUID();

const stages: {
  task: Task;
  pull: number;
  state: RunState;
  checks: Check[];
  // The tests of its change were checked too.
  broken?: true;
  // Why the Chief of Staff left out who checks the tests.
  left?: string;
  more?: Partial<ShownRun>;
  // What its bots say that they checked.
  sent?: Parameters<typeof withReports>[1];
  // How its last final check proves each criterion. Ducky keeps the words of the bots.
  list?: Parameters<typeof withReports>[2];
  // Its reviewer looks at the page, and leaves images.
  tested?: true;
}[] = [
  {
    task: task(86, "Name a plant from its photo", "plants"),
    pull: 96,
    state: { kind: "waiting", step: "final" },
    checks: [
      answered(
        3,
        "e096",
        {
          kind: "back",
          to: "findings",
          reason:
            "The task asks for a message when no plant is found, and the code shows an empty page. The comment about it was resolved without a change.",
          decisions: [
            "Kept the smaller photo that goes to the search, because the task allows it.",
          ],
        },
        toAuthor(2),
      ),
    ],
  },
  {
    task: task(87, "Remove a plant with its photos", "plants"),
    pull: 97,
    state: { kind: "ready", at: ago(38), ...result },
    left: "The change only removes files, and its tests are about the texts.",
    checks: [
      answered(
        64,
        "e197",
        {
          kind: "back",
          to: "ci",
          reason: "CI failed. The test of the empty list expects the old text.",
          question: "Must the photos also leave the backup?",
          decisions: [],
        },
        toAuthor(63),
        { kind: "outdated", at: ago(50) },
      ),
      answered(38, "e097", {
        kind: "ask",
        because: "loss",
        question: "Must the photos also leave the backup?",
        reason:
          "Every criterion is met and CI passed. But this also deletes the copies in the backup, and nobody can get them back.",
        recommend: {
          do: "send",
          message:
            "Keep the photos in the backup for 30 days, then delete them. Say it in the text before the button.",
        },
        decisions: [
          "Refused the finding about the name of the button, because the task names it.",
        ],
      }),
    ],
  },
  {
    task: task(88, "Show the next watering on the icon", "plants", {
      completed: true,
    }),
    pull: 98,
    state: {
      ...{ kind: "stopped", step: "final", at: ago(69) },
      reason: "Ducky merged the pull request.",
    },
    checks: [
      answered(
        70,
        "e098",
        {
          kind: "merge",
          reason:
            "The icon shows the next watering, also after a restart. Both comments are fixed in the code, and CI passed.",
          decisions: [
            "It stores the date of the next watering in a new column, and no plant is lost.",
            "Refused the finding about the longer form, because the task asks for both dates.",
          ],
          toTry: "Look at the icon on your phone the day after a watering.",
        },
        { kind: "merging", at: ago(69) },
        { kind: "merged", at: ago(69), by: "ducky" },
      ),
    ],
    more: { dismissed: true },
  },
  {
    task: task(89, "Sort the plants by room", "plants"),
    pull: 99,
    state: { kind: "ready", at: ago(25), ...result },
    checks: [
      answered(
        40,
        "e099",
        {
          kind: "ask",
          because: "scope",
          question:
            "A plant can be in two rooms, and the task wants each plant once. Which room counts?",
          reason:
            "Every other criterion is met and CI passed. The list shows such a plant in the room that was chosen first.",
          recommend: { do: "merge" },
          decisions: [],
        },
        asked,
      ),
      answered(25, "e099", {
        kind: "merge",
        reason:
          "The list keeps the rooms in the order of the owner. No comment is open, and CI passed.",
        decisions: [
          "A plant in two rooms shows once, in the room that was chosen first, because you accepted it.",
          "A plant without a room comes last, because the task does not say where.",
        ],
      }),
    ],
    more: { byYou: true },
    sent: [
      [
        "open",
        {
          ...{ at: ago(120), commit: commitId("e199") },
          checked: [
            {
              what: "The order of the rooms",
              how: "npm test -- rooms",
              result: "12 tests passed",
            },
          ],
          notChecked: [
            {
              what: "A plant in two rooms",
              why: "The task does not say which room counts.",
            },
          ],
          criteria: [
            {
              number: 3,
              about: "No plant is lost when the rooms get an order",
              state: "met",
              proof: {
                ...{ kind: "data", way: "run", unit: "plants" },
                how: "npm run rooms:order on a copy with 40 rooms",
                result: "Every plant keeps its room",
                ...{ before: 214, after: 214, errors: 0 },
              },
            },
          ],
        },
      ],
      [
        "review",
        {
          ...{ at: ago(90), commit: commitId("e099"), findings: 2 },
          checked: [
            {
              what: "The change of the list",
              how: "Read all of it against the main branch",
              result: "2 findings, both about a plant without a room",
            },
            {
              what: "The list after a new start",
              how: "npm test -- list",
              result: "8 tests passed",
            },
          ],
          notChecked: [],
          criteria: [
            {
              number: 1,
              about: "The list shows the plants by room",
              state: "met",
              proof: {
                ...{ kind: "screen", way: "steps" },
                how: "Open the list with plants in three rooms",
                result: "Each room has a title with its plants below it",
                images: ["list-of-the-plants"],
              },
            },
            {
              number: 2,
              about: "The plants change places without a new start",
              state: "met",
              proof: {
                ...{ kind: "screen", way: "steps" },
                how: "Open the list, then choose By room",
                result: "The plants move to their rooms at once",
                ...{ images: [], video: true },
              },
            },
            {
              number: 4,
              about: "A new plant stays in its room after a restart",
              state: "met",
              proof: {
                ...{ kind: "bug", way: "steps" },
                how: "Add a plant to the kitchen, then start again",
                before: "The plant is in no room",
                result: "The plant is in the kitchen",
              },
            },
          ],
        },
      ],
      [
        "fix",
        {
          ...{ at: ago(70), commit: commitId("e099") },
          checked: [
            {
              what: "All checks of the project",
              how: "npm run check",
              result: "Passed",
            },
          ],
          notChecked: [],
        },
      ],
    ],
    tested: true,
    list: ([author, tester]) => [
      ...[1, 2, 4].map((number) => ({
        ...{ number, about: "As the bot says it", state: "works" as const },
        ...{ from: tester.id, of: number },
      })),
      {
        ...{ number: 3, about: "As the bot says it", state: "works" },
        ...{ from: author.id, of: 3 },
        why: "The commit after it only changes the list, and not what is stored.",
      },
      {
        ...{ number: 5, about: "The other lists stay the same" },
        state: "works",
        proof: {
          ...{ kind: "ci", check: "Unit tests" },
          how: "The tests of the other lists did not change, and they pass",
        },
      },
    ],
  },
  {
    task: task(100, "Let a neighbor water the plants", "plants"),
    pull: 101,
    state: { kind: "ready", at: ago(31), ...result },
    checks: [
      answered(31, "e101", {
        kind: "ask",
        because: "access",
        question:
          "Can everyone who has the link see the list, also without a password?",
        reason:
          "The other criteria are proven and CI passed, but no bot has a phone for the message. The task asks for a link, but it does not say who can open it. The link ends after one week and shows no address.",
        recommend: { do: "merge" },
        decisions: [
          "The link ends after one week, because the task names no time.",
        ],
      }),
    ],
    broken: true,
    sent: [
      [
        "review",
        {
          ...{ at: ago(80), commit: commitId("e101"), findings: 0 },
          checked: [
            {
              what: "The change of the link",
              how: "Read all of it against the main branch",
              result: "No problem found",
            },
          ],
          criteria: [
            {
              number: 1,
              about: "A neighbor sees the list with the link",
              state: "met",
              proof: {
                ...{ kind: "other", way: "steps" },
                how: "Open the link in a browser without an account",
                result: "The list shows, with a button for each plant",
              },
            },
            {
              number: 2,
              about: "A neighbor can water, and change nothing else",
              state: "met",
            },
            {
              number: 3,
              about: "The owner gets a message on the phone",
              state: "not checked",
            },
          ],
        },
      ],
      [
        "review",
        {
          ...{ at: ago(60), commit: commitId("e101"), findings: 2 },
          checked: [
            {
              what: "The tests of the link and of the list",
              how: "npm test -- share",
              result: "14 tests passed before the first bug",
            },
          ],
          said: [
            {
              ...{ number: 1, kind: "test" },
              about: "No test opens a link on its last day",
            },
            {
              ...{ number: 2, kind: "test" },
              about: "No test has a list that cannot be read",
            },
          ],
          bugs: {
            tried: [
              ...(
                [
                  ["The link works after its end", "An old link is refused"],
                  ["The link ends one day early"],
                  ["Everyone can remove a plant", "A neighbor only waters"],
                  ["The address is in the list", "The list has no address"],
                  ["A second click waters twice", "One click counts once"],
                  ["An error of the list is ignored"],
                  ["A wrong link opens the list", "A wrong link is refused"],
                  ["The owner gets no message", "The owner reads who came"],
                  ["The link has no end", "A new link has its end"],
                  ["The last plant is missing", "The list has every plant"],
                ] as const
              ).map(([about, caughtBy]) => ({ about, caughtBy })),
            ],
            notTried: 0,
          },
        },
      ],
    ],
    list: ([review]) => [
      {
        ...{ number: 1, about: "As the bot says it", state: "works" },
        ...{ from: review.id, of: 1 },
      },
      {
        ...{ number: 2, about: "As the bot says it", state: "works" },
        proof: {
          kind: "code",
          how: "server/share.ts, a request to remove a plant with the link",
          result: "It is refused, because the link only allows to water",
        },
      },
      {
        ...{ number: 3, about: "As the bot says it", state: "not checked" },
        why: "No bot has a phone that gets the messages.",
      },
    ],
  },
  {
    // The first check asked for a proof, and the second one had it.
    task: task(116, "Count the days without rain", "plants", {
      completed: true,
    }),
    pull: 117,
    state: {
      ...{ kind: "stopped", step: "final", at: days(8) },
      reason: "Ducky merged the pull request.",
    },
    checks: [
      answered(
        8 * 1440 + 60,
        "e117",
        {
          ...{ kind: "back", to: "findings", reviewer: askedReviewer },
          points: [
            "The count starts again after a day with rain. A test of the page would prove it.",
          ],
          reason:
            "No report says that somebody looked at the page after a day with rain.",
          decisions: [],
        },
        {
          ...{ kind: "sent", at: ago(8 * 1440 + 58), to: "findings" },
          requestId: crypto.randomUUID(),
        },
        { kind: "outdated", at: ago(8 * 1440 + 40), reported: true },
      ),
      answered(
        8 * 1440 + 10,
        "e117",
        {
          kind: "merge",
          reason:
            "Every criterion is met and CI passed. The reviewer saw the count start again after a day with rain.",
          decisions: [],
        },
        { kind: "merging", at: days(8) },
        { kind: "merged", at: days(8), by: "ducky" },
      ),
    ],
    more: { dismissed: true, createdAt: days(9) },
    sent: [
      ["open"],
      [
        "review",
        {
          ...{ at: ago(8 * 1440 + 120), commit: commitId("e117"), findings: 0 },
          checked: [
            {
              what: "The change of the count",
              how: "Read all of it against the main branch",
              result: "No problem found",
            },
          ],
          notChecked: [
            {
              what: "The page after a day with rain",
              why: "The test data had no such day.",
            },
          ],
        },
      ],
      [
        "final",
        {
          ...{ at: ago(8 * 1440 + 41), commit: commitId("e117"), findings: 0 },
          checked: [
            {
              what: "The count after a day with rain",
              how: "Opened the page with a new day in its data",
              result: "It starts again at 0",
            },
          ],
          notChecked: [],
          followed: [
            { kind: "instructions", from: "project", name: "AGENTS.md" },
            { kind: "skill", from: "project", name: "start-plants" },
            { kind: "skill", from: "computer", name: "browser-check" },
          ],
          notFollowed: [
            {
              rule: "Ask the gardener on duty for a review",
              why: "Ducky does not let a bot ask a person for a review.",
            },
          ],
        },
      ],
    ],
  },
];

// Nobody started the last one.
export const tasks = [
  ...stages.map((s) => s.task),
  task(92, "Share a plant with a friend", "plants"),
];

export const prs: PR[] = stages
  .filter((s) => !s.task.completed)
  .map(({ checks, pull, state, task }) => ({
    ...pullOf(pull, task),
    headRefOid: checks.at(-1)!.head,
    // The author pushes to it now.
    ...(state.kind === "waiting" && {
      ci: "pending" as const,
      checks: [{ name: "Unit tests", status: "pending" as const }],
    }),
    review: "pending",
  }));

export const runs = stages.map(
  (
    { broken, checks, left, list, more, pull, sent, state, task, tested },
    i,
  ): ShownRun => {
    const run: ShownRun = {
      id: "20000000-0000-4000-8000-00000000000" + (i + 1),
      ...{ projectId: project.id, taskId: task.id, title: task.title },
      ...{ botId: gardener.id, createdAt: ago(200) },
      pull: { number: pull, url: pullOf(pull, task).url },
      ...{ state, result, checks },
      steps: [
        {
          ...{ id: "code", by: gardener.id },
          requestId: "20000000-0000-4000-8000-00000000000" + (i + 1),
        },
        { id: "open", by: "author", requestId: crypto.randomUUID() },
        {
          ...{ id: "review", by: reviewer.id, review: "done" },
          use: tested ? "tester" : "reviewer",
          requestId: checks[0].answer?.reviewer ?? crypto.randomUUID(),
        },
        ...(broken
          ? [
              {
                ...{ id: "review" as const, by: checker.id },
                ...{ review: "done" as const, use: "test-checker" as const },
                requestId: crypto.randomUUID(),
              },
            ]
          : []),
        ...(left
          ? [
              {
                ...{ id: "review" as const, by: checker.id },
                ...{ review: "skipped" as const, use: "test-checker" as const },
                ...{ left: "lead" as const, reason: left },
                requestId: crypto.randomUUID(),
              },
            ]
          : []),
        { id: "fix", by: "author", requestId: crypto.randomUUID() },
        {
          ...{ id: "final", by: chief.id, use: "final-checker" },
          requestId: checks.at(-1)!.requestId,
        },
      ],
      ...more,
    };
    return sent ? withReports(run, sent, list) : run;
  },
);

export const workflow: Workflow = {
  ...{ sourceId: source.id, on: true, openPR: true },
  ...{ review: [reviewer.id, checker.id], fix: "author", final: chief.id },
  uses: { [checker.id]: "test-checker" },
};

// Its Chief of Staff chooses the reviewers.
export const place: ReviewPlace = {
  ...{ sourceId: source.id, in: onPull, summary: true, chooses: "lead" },
};

export const merging: Merging = {
  ...{ sourceId: source.id, by: "lead", since: days(9) },
  guarded: ["server/storage/", "**/*.sql"],
};

// The answers of workflows that are not listed any more.
export const earlier = (
  [
    [71, "Water several plants at once", 2],
    [64, "Write the name of a plant in two languages", 4],
    [58, "Show a plant without a photo", 6],
  ] as const
).map(([number, title, ago]) => ({
  ...{ id: crypto.randomUUID(), projectId: project.id, title },
  pull: { number, url: pullOf(number, task(number, title, "plants")).url },
  checks: [
    answered(
      ago * 1440,
      "e0" + number,
      {
        kind: "merge",
        reason: "Every criterion is met, no comment is open, and CI passed.",
        decisions: [],
      },
      { kind: "merged", at: days(ago), by: "you" },
    ),
  ],
}));

// The author of each task, and the agents of its final checks. Without `workflow`, they
// take no place from the samples of the limits.
const workers = runs.flatMap((run, i) => {
  const { checks = [], id, pull, title } = run;
  const { task } = stages[i];
  const taskId = task.id;
  const pr = pullOf(pull!.number, task);
  const works = run.state.kind === "waiting";
  const author = { requestId: id, bot: gardener, agentId: "demo-" + id };
  const talk =
    i === talked
      ? { requestId: talkId, bot: chief, agentId: "demo-" + talkId }
      : undefined;
  const all = [
    { ...author, profile: "auto" as const },
    ...(talk ? [{ ...talk, profile: talkJob } as const] : []),
    ...checks.map(({ requestId }) => ({
      ...{ bot: chief, agentId: "demo-" + requestId, ...talk, requestId },
      profile: "final-checker" as const,
    })),
    // What they sent back is a message to the author.
    ...checkLaunches(run)
      .filter((x) => !checks.some((c) => c.requestId === x))
      .map((requestId) =>
        checks[0].answer?.reviewer
          ? {
              ...{ requestId, bot: reviewer, agentId: "demo-" + requestId },
              profile: "reviewer" as const,
            }
          : {
              ...{ ...author, requestId },
              profile: "final-fixer" as const,
            },
      ),
  ];
  return all.map(({ agentId, bot, profile, requestId }) => {
    const running = works && agentId === author.agentId;
    // In Orca, which the demo can open.
    const inOrca = agentId === talk?.agentId;
    const orchestrator = inOrca ? "orca" : "paseo";
    // One that ended days ago has done nothing since.
    const ended = "at" in run.state ? run.state.at! : ago(72);
    const updatedAt = running ? ago(1) : [ended, ago(72)].sort()[0];
    return {
      agent: {
        ...{ id: agentId, orchestrator, launchId: requestId },
        ...{ canStop: !inOrca, canOpen: inOrca, taskId },
        title: agentName({ taskId, bot, profile }),
        workspace: { id: "plants-" + pr.number, name: title },
        ...{ provider: bot.settings.provider, account: bot.settings.account },
        ...{ branch: pr.branch, prNumber: pr.number, prVia: "branch" },
        ...{ prRepository: project.repository, branchPRs: [pr.url] },
        taskLinks: [{ taskId, via: "agent" }],
        status: running ? "running" : "done",
        stage: running ? "Finishing the work" : undefined,
        updatedAt,
      } satisfies Agent as Agent,
      assignment: {
        ...{ requestId, projectId: project.id, taskId, agentId, profile },
        ...{ workspaceId: "plants-" + pr.number, botId: bot.id },
        ...{ orchestrator, provider: bot.settings.provider },
        // A message to an agent that another launch started.
        existingAgentId: agentId === "demo-" + requestId ? undefined : agentId,
        prNumber: profile === "auto" ? undefined : pr.number,
        createdAt: running ? ago(2) : [updatedAt, ago(90)].sort()[0],
        status: "started",
      } satisfies Assignment as Assignment,
    };
  });
});

// The first launch of each agent. The others are messages to it.
export const agents = workers
  .map((w) => w.agent)
  .filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i);

export const assignments = workers.map((w) => w.assignment);

const [, asking, merged] = runs;

export const activity: Activity[] = [
  {
    ...{ id: 101, at: ago(38), kind: "workflow-asks" },
    ...{ item: runItem(asking.id), title: asking.title },
  },
  {
    ...{ id: 102, at: ago(69), kind: "workflow-merged" },
    ...{ item: runItem(merged.id), title: merged.title, url: merged.pull!.url },
    detail: merged.checks![0].answer!.decisions!.join(" "),
  },
];
