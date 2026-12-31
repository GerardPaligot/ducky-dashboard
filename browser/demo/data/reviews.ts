import { review as alone } from "./alone.ts";
import { countFindings, secretNote } from "../../../shared/local.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import {
  type LocalFinding,
  type LocalReview,
  type ReviewPlace,
  type TaskReview,
} from "../../../shared/schema/local.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import {
  author,
  type RunState,
  type ShownRun,
  type Workflow,
} from "../../../shared/schema/workflows.ts";
import { withServices } from "../../../shared/services.ts";
import { ago, commitId } from "./basics.ts";
import { found as early } from "./early-start.ts";
import { work } from "./folders.ts";
import { review as largest } from "./largest.ts";

// A project whose bots review on this Mac, before the pull request.
const repository = "example/songs";

export const source: SourceProject = {
  orchestrators: ["paseo"],
  id: work + "/songs",
  name: "Songs",
  repository,
  workspaceCount: 1,
  workspaces: [{ id: "ws-9", name: "Main" }],
};

export const project: DuckyProject = withServices({
  id: "songs",
  sourceId: source.id,
  workspaceId: "ws-9",
  workspaceName: "Main",
  tasks: { tracker: "github" },
  name: "songs",
  repository,
});

export const place: ReviewPlace = {
  ...{ sourceId: source.id, in: "ducky", summary: true, corrects: "bugs" },
};

const bot = (name: string, more: Partial<Bot>): Bot => ({
  id: crypto.randomUUID(),
  ...{ sourceId: source.id, name, picture: "bird", kind: "implementer" },
  settings: { orchestrator: "paseo", account: "claude", provider: "claude" },
  ...{ instructions: "", comments: false },
  ...more,
});

export const drummer = bot("Drummer", { picture: "panda" });
const listener = bot("Listener", {
  ...{ picture: "cat", kind: "reviewer", comments: true },
});
// The only reviewer here with a model of its own.
const tuner = bot("Tuner", {
  ...{ picture: "fish", kind: "reviewer" },
  settings: {
    ...{ orchestrator: "paseo", account: "claude", provider: "claude" },
    model: "demo-claude",
  },
});

export const bots = [drummer, listener, tuner];

export const workflow: Workflow = {
  ...{ sourceId: source.id, on: true, openPR: true },
  ...{ review: [listener.id, tuner.id], fix: author },
};

const none = { tasks: [], unchecked: 0 };

export const task = (number: number, title: string): Task => ({
  id: repository + "#" + number,
  title,
  url: "",
  project: project.name,
  projects: [{ id: repository, name: project.name }],
  relations: { blockedBy: none, blocking: none },
});

type Found = Pick<
  LocalFinding,
  | "type"
  | "file"
  | "line"
  | "text"
  | "secret"
  | "replacedAt"
  | "kind"
  | "proof"
  | "toRead"
> & {
  by: Bot;
  // The commit that fixes it, or why nobody fixes it. Absent without an answer.
  fixed?: string;
  refused?: string;
};

const fixedOnes: Found[] = [
  ["app/list/songs.tsx", "The list is sorted again at each letter typed."],
  ["app/list/songs.tsx", "Two songs with the same name change their place."],
  ["app/list/artist.tsx", "An artist without a name is shown as a dash."],
  ["app/list/order.ts", "The order ignores the accents of a name."],
  ["app/list/order.test.ts", "No test has a name that starts with a number."],
  ["app/player/next.ts", "The next song follows the old order."],
  ["server/songs.ts", "The order is not kept after a new start."],
  ["server/songs.ts", "A list without a song gives an error."],
  ["styles/list.css", "The menu of the order hides the first song."],
  ["docs/list.md", "The page does not name the new order."],
].map(([file, text], i) => ({
  by: i % 2 ? tuner : listener,
  ...{ type: "fix", file, line: 12 + i * 7, text, fixed: "ab64" },
}));

const stages: {
  id: string;
  task: Task;
  state: RunState;
  reviewed: Agent["status"][];
  found: Found[];
  note?: string;
  sends: number;
  // Of the last message, and those that wait for the next one.
  correcting?: number;
  queued?: number;
  pull?: number;
}[] = [
  {
    id: "90000000-0000-4000-8000-000000000001",
    task: task(61, "Show the chords above the words"),
    state: { kind: "waiting", step: "review" },
    // The second reviewer works in a folder of its own, so the author corrects meanwhile.
    reviewed: ["done", "running"],
    ...{ sends: 1, correcting: 1, queued: 1 },
    found: [
      {
        ...{ by: listener, type: "fix", line: 48 },
        file: "app/words/lines.tsx",
        text: 'The name of a chord is added as HTML, so **a chord** named <img src="https://example.com/a.png"> loads an image. See [the list](https://example.com/list) for the other place.',
      },
      {
        ...{ by: listener, type: "perf", line: 1204 },
        file: "app/words/generated/with/a/very/long/path/that/does/not/fit/on/a/phone/ChordsAboveTheWordsOfEachLineOfTheSongWithTheirPosition.generated.tsx",
        text: "Each scroll calls recomputeThePositionOfEveryChordAboveEveryWordOfTheWholeSongAgainAndAgain. Keep the result until the size changes.",
      },
    ],
  },
  {
    id: "90000000-0000-4000-8000-000000000002",
    task: task(62, "Play a song without the network"),
    state: {
      ...{ kind: "waiting", step: "fix", you: true },
      note: "1 finding has no answer. Send again, or open the pull request anyway.",
    },
    reviewed: ["done", "done"],
    sends: 1,
    note: "The player did not start without the network, so 2 of 5 criteria were not tested.",
    found: [
      {
        ...{ by: listener, type: "fix", line: 31, fixed: "ab62" },
        file: "app/player/offline.ts",
        text: "A download that stops leaves half of a song. The player then plays it as a whole one.",
      },
      {
        ...{ by: tuner, type: "test" },
        file: "app/player/offline.test.ts",
        text: "No test covers a disk that is full.",
        refused:
          "The tests cannot fill a disk, and the code has the same path for each error.",
      },
      {
        ...{ by: tuner, type: "fix", line: 77 },
        file: "app/player/queue.ts",
        text: "The queue skips a song that is still downloading. It must wait for it.",
      },
    ],
  },
  {
    id: "90000000-0000-4000-8000-000000000003",
    task: task(63, "Read the words from a server"),
    state: {
      ...{ kind: "waiting", step: "open", you: true },
      note: secretNote({ secrets: 1 }),
    },
    reviewed: ["done", "done"],
    sends: 1,
    found: [
      {
        ...{ by: listener, type: "fix", line: 4, fixed: "ab63", secret: true },
        file: "server/words/config.ts",
        text: "The key of the server is in the code. Read it from the settings.",
      },
    ],
  },
  // The owner squashed the work before the pull request.
  {
    id: "90000000-0000-4000-8000-000000000005",
    task: task(66, "Repeat a part of a song"),
    state: {
      ...{ kind: "waiting", step: "open", you: true, head: commitId("e072") },
      note: "#72 does not have the last commits of this work. Push them to its branch, or go on with this one.",
    },
    reviewed: ["done", "done"],
    sends: 1,
    pull: 72,
    found: [
      {
        ...{ by: listener, type: "fix", line: 52, fixed: "ab66" },
        file: "app/player/repeat.ts",
        text: "The part starts again one second too late.",
      },
    ],
  },
  // The author corrected what is wrong. The improvements wait for the owner, who already saw
  // this one.
  {
    id: "90000000-0000-4000-8000-000000000006",
    task: task(67, "Show the length of a song"),
    state: { kind: "ready", at: ago(35), open: 0, fixed: true },
    reviewed: ["done", "done"],
    sends: 1,
    pull: 73,
    found: [
      {
        ...{ by: listener, type: "fix", line: 18, fixed: "ab67", kind: "bug" },
        file: "app/player/length.ts",
        text: "A song of one hour shows 0:00.",
        proof: {
          way: "run",
          how: "npm test -- length.test.ts, with a song of 3,600 seconds",
          result: "It shows 0:00, and 1:00:00 was expected.",
        },
      },
      {
        ...{ by: tuner, type: "test", fixed: "ab67", kind: "test" },
        file: "app/player/length.test.ts",
        text: "No test has a song without a length.",
      },
      {
        ...{ by: listener, type: "refactor", line: 40, kind: "improvement" },
        ...{ file: "app/player/length.ts", toRead: true },
        text: "The two functions that round the seconds could be one.",
      },
      {
        ...{ by: tuner, type: "style", line: 7, kind: "improvement" },
        ...{ file: "styles/player.css", toRead: true },
        text: "The length could have the same size as the name of the song.",
      },
      {
        ...{ by: tuner, type: "docs", kind: "improvement" },
        ...{ file: "docs/player.md", toRead: true },
        text: "The page about the player could say where the length is.",
      },
    ],
  },
  // The owner already saw this one, so it needs nobody.
  {
    id: "90000000-0000-4000-8000-000000000004",
    task: task(64, "Sort the songs by artist"),
    state: { kind: "ready", at: ago(35), open: 0, fixed: true },
    reviewed: ["done", "done"],
    sends: 1,
    pull: 71,
    found: [
      ...fixedOnes,
      {
        ...{ by: tuner, type: "refactor" },
        file: "app/list/order.ts",
        text: "The two functions that compare names could be one.",
        refused: "The other one goes away with the next task.",
      },
      {
        ...{ by: listener, type: "docs", line: 9 },
        file: "README.md",
        text: "The list of the features does not name the order.",
        refused: "The README names no small feature.",
      },
    ],
  },
];

export const tasks = [
  // Nobody started it.
  task(65, "Print the words of a song"),
  ...stages.map((s) => s.task),
];

export const link = (number: number) =>
  `https://github.com/${repository}/pull/${number}`;

export const pullFor = (number: number, { id, title }: Task): PR => ({
  ...{ number, title, url: link(number), taskId: id },
  ...{ headRefOid: commitId("e0" + number), baseRefName: "main" },
  ...{ branch: "songs-" + id.split("#")[1], isCrossRepository: false },
  ...{ ci: "passed", checks: [{ name: "Unit tests", status: "passed" }] },
  ...{ review: "pending", mine: true, conflicts: false, unresolved: 0 },
  ...{ mergeState: "allowed", updatedAt: ago(0) },
});

export const prs = stages.flatMap(({ pull, task }) =>
  pull
    ? {
        ...{ ...pullFor(pull, task), updatedAt: ago(35) },
        // One waits for somebody else.
        mergeState: pull === 73 ? ("approval" as const) : ("allowed" as const),
      }
    : [],
);

const commitOf = ({ id }: Task) => commitId("c0" + id.split("#")[1]);

const started = stages.map((stage) => ({
  ...stage,
  sent: Array.from({ length: stage.sends }, () => crypto.randomUUID()),
  reviewers: [listener, tuner].map((bot, i) => ({
    ...{ bot, requestId: crypto.randomUUID() },
    status: stage.reviewed[i],
  })),
}));

// Without `workflow`, so that they take no place from the samples of the limits.
const workers = started.flatMap(({ correcting, id, pull, reviewers, task }) =>
  [
    {
      ...{ bot: drummer, requestId: id },
      status: correcting ? ("running" as const) : ("done" as const),
    },
    ...reviewers,
  ].map(({ bot, requestId, status }) => {
    const code = requestId === id;
    const apart = !!correcting && status === "running";
    const profile = code ? ("auto" as const) : ("reviewer" as const);
    const number = task.id.split("#")[1];
    const agentId = `demo-songs-${number}-${bot.name.toLowerCase()}`;
    const agent: Agent = {
      ...{ id: agentId, orchestrator: "paseo", canStop: true, canOpen: false },
      launchId: requestId,
      title: agentName({ taskId: task.id, bot, profile }),
      workspace: { id: "songs-" + number, name: task.title },
      branch: "songs-" + number,
      ...(pull && {
        ...{ prNumber: pull, prRepository: repository, prVia: "branch" },
        branchPRs: [link(pull)],
      }),
      ...{ provider: "claude", account: "claude", status },
      ...{ taskId: task.id, taskLinks: [{ taskId: task.id, via: "agent" }] },
      unread: status !== "running",
      stage:
        status !== "running"
          ? undefined
          : code
            ? "Correcting a finding"
            : "Reading the change",
      updatedAt: ago(status === "running" ? 1 : code ? 60 : 40),
    };
    const assignment: Assignment = {
      ...{ requestId, projectId: project.id, taskId: task.id, agentId },
      ...{ botId: bot.id, profile, orchestrator: "paseo", provider: "claude" },
      workspaceId: agent.workspace!.id,
      worktreeId: code || apart ? undefined : agent.workspace!.id,
      ...{ createdAt: ago(code ? 90 : 50), status: "started" },
    };
    return { agent, assignment };
  }),
);

export const agents = workers.map((w) => w.agent);

// The author gets the message in the agent that it has.
const messages = started.flatMap(({ correcting, id, sent }) => {
  const { assignment } = workers.find((w) => w.assignment.requestId === id)!;
  return correcting
    ? sent.map((requestId): Assignment => ({
        ...{ ...assignment, requestId, profile: "findings-fixer" },
        ...{ existingAgentId: assignment.agentId, agentId: undefined },
        createdAt: ago(12),
      }))
    : [];
});

export const assignments = [...workers.map((w) => w.assignment), ...messages];

// What the bots found in each task, by the ID of its workflow. It changes with what the
// owner does.
export const reviews = new Map<string, Omit<TaskReview, "reports">>(
  started.map(({ found, id, note, reviewers, task }) => {
    const commit = commitOf(task);
    const launchOf = (bot: Bot) =>
      reviewers.find((r) => r.bot === bot)!.requestId;
    return [
      id,
      {
        reviews: reviewers
          .filter((r) => r.status === "done")
          .map(({ bot, requestId }, i): LocalReview => ({
            ...{ id: requestId, runId: id, botId: bot.id, at: ago(42) },
            ...{ commit, note: i ? undefined : note },
          })),
        findings: found.map(
          ({ by, fixed, refused, ...finding }, i): LocalFinding => ({
            ...finding,
            ...{ id: `${launchOf(by)}.${i}`, runId: id, at: ago(42) },
            ...{ reviewer: launchOf(by), botId: by.id, commit },
            answer: fixed
              ? { kind: "fixed", at: ago(38), commit: commitId(fixed) }
              : refused
                ? { kind: "refused", at: ago(38), reason: refused }
                : undefined,
          }),
        ),
      },
    ];
  }),
);

reviews.set(...largest);
reviews.set(...alone);
reviews.set(...early);

export const runs = started.map(
  ({
    correcting = 0,
    id,
    pull,
    queued = 0,
    reviewers,
    sent,
    state,
    task,
  }): ShownRun => {
    const counts = countFindings(reviews.get(id)!.findings);
    return {
      ...{ id, projectId: project.id, taskId: task.id, title: task.title },
      ...{ botId: drummer.id, createdAt: ago(90), state },
      ...(pull && {
        pull: { number: pull, url: link(pull) },
        ...(state.kind === "ready" && {
          ...{ result: { open: 0, fixed: true }, seen: true },
        }),
      }),
      local: {
        ...{ ...counts, correcting, queued },
        ...{ commit: commitOf(task), sends: sent },
        ...(state.kind === "waiting" &&
          state.step === "fix" &&
          state.you && { unanswered: true }),
      },
      steps: [
        { id: "code", by: drummer.id, requestId: id },
        { id: "commit", by: author, requestId: crypto.randomUUID() },
        ...reviewers.map(({ bot, requestId, status }) => ({
          ...{ id: "review" as const, by: bot.id, use: "reviewer" as const },
          requestId,
          review: status === "done" ? ("done" as const) : ("working" as const),
        })),
        { id: "fix", by: author, requestId: sent.at(-1) },
        { id: "open", by: author, requestId: crypto.randomUUID() },
      ],
    };
  },
);
