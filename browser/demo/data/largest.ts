import { countFindings } from "../../../shared/local.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import {
  type LocalFinding,
  type TaskReview,
} from "../../../shared/schema/local.ts";
import { type ProfileId } from "../../../shared/schema/profiles.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import { ago, commitId } from "./basics.ts";
import { answered, reviewer, toAuthor } from "./checks.ts";
import { withReports } from "./reports.ts";
import { chief, gardener, project, pullOf, source, task } from "./roadmaps.ts";

// A task with as much as a task can have: 10 steps, 12 agents, 5 final checks, 22 comments,
// 14 images and a long question. The screen of a task has to stay short with it.
const id = "20000000-0000-4000-8000-0000000000ff";
const taken = task(104, "Plan the garden for a whole year", "plants");
const pull: PR = { ...pullOf(105, taken), headRefOid: commitId("e505") };
const link = { number: pull.number, url: pull.url };
const commit = commitId("c505");

// They did their work and left the team, so no other page has them.
const former = (["Ant", "Bee", "Wasp", "Moth"] as const).map((name): Bot => ({
  ...{ id: crypto.randomUUID(), sourceId: source.id, name, picture: "bug" },
  ...{ kind: "reviewer", settings: gardener.settings, instructions: "" },
  ...{ comments: true, deleted: true },
}));

export const bots = former;

export const question =
  "The plan of a year shows the plants of the garden and the plants of the house in the same list. The task names only the garden, but the old page also had the house. Must the plan keep both, with a filter that starts on the garden, or must the plants of the house leave this page and get a page of their own?";

const back = (minutes: number, number: number, reason: string) =>
  answered(
    minutes,
    "e50" + number,
    { kind: "back", to: "findings", reason, decisions: [] },
    toAuthor(minutes - 1),
    { kind: "outdated", at: ago(minutes - 20) },
  );

const checks = [
  back(260, 1, "The plan starts in January, also when the owner starts later."),
  back(220, 2, "A month without work shows an empty box without a text."),
  back(180, 3, "The comment about the names of the months has no change."),
  back(140, 4, "A plant that was removed stays in the plan of the next month."),
  answered(30, "e505", {
    ...{ kind: "ask", because: "scope", question },
    reason:
      "Every other criterion is met and CI passed. The two lists use the same data, so both ways are safe.",
    recommend: {
      do: "send",
      message:
        "Keep both in one page, with a filter that starts on the garden. Keep the choice of the owner after a new start.",
    },
    decisions: [
      "The plan starts with the current month, because the task names no month.",
      "A plant that was removed leaves the plan at once.",
      "Refused the finding about the colors of the months, because the task names them.",
    ],
    toTry: "Print the plan of a year on your own printer.",
  }),
];

const reviews = [reviewer, ...former].map((bot) => ({
  ...{ bot, requestId: crypto.randomUUID() },
}));

const files = ["app/plan/year.tsx", "app/plan/month.tsx", "server/plan.ts"];

const findings = Array.from({ length: 22 }, (_, i): LocalFinding => {
  const { bot, requestId } = reviews[i % reviews.length];
  return {
    ...{ id: `${requestId}.${i}`, runId: id, reviewer: requestId },
    ...{ botId: bot.id, at: ago(320), commit, type: "fix" },
    ...{ file: files[i % files.length], line: 10 + i * 9 },
    text: `Month ${(i % 12) + 1} shows the work of the month before it when the page stays open at midnight.`,
    answer:
      i % 7 === 6
        ? {
            ...{ kind: "refused", at: ago(300) },
            reason: "The page is read again at midnight.",
          }
        : { kind: "fixed", at: ago(300), commit: commitId("c506") },
  };
});

export const review: [string, Omit<TaskReview, "reports">] = [
  id,
  {
    reviews: reviews.map(({ bot, requestId }) => ({
      ...{ id: requestId, runId: id, botId: bot.id, at: ago(320), commit },
    })),
    findings,
  },
];

const [fix, solve] = [crypto.randomUUID(), crypto.randomUUID()];
const result = { open: 0, fixed: true as const, solved: true as const };

const said = (minutes: number, commit: string, unchecked?: string) => ({
  ...{ at: ago(minutes), commit },
  checked: [
    {
      what: "The plan of the twelve months",
      how: "npm test -- plan",
      result: "31 tests passed",
    },
  ],
  notChecked: unchecked
    ? [{ what: unchecked, why: "The test data has no such garden." }]
    : [],
});

export const run = withReports(
  {
    ...{ id, projectId: project.id, taskId: taken.id, title: taken.title },
    ...{ botId: gardener.id, createdAt: ago(420), pull: link },
    state: { kind: "ready", at: ago(30), ...result },
    ...{ result, checks },
    local: {
      ...countFindings(findings),
      correcting: 0,
      queued: 0,
      commit,
      sends: [fix],
    },
    conflicts: { by: gardener.id, requestIds: [solve] },
    steps: [
      { id: "code", by: gardener.id, requestId: id },
      { id: "commit", by: "author", requestId: crypto.randomUUID() },
      ...reviews.map(({ bot, requestId }) => ({
        ...{ id: "review" as const, by: bot.id, use: "reviewer" as const },
        ...{ requestId, review: "done" as const },
      })),
      { id: "fix", by: "author", requestId: fix },
      { id: "open", by: "author", requestId: crypto.randomUUID() },
      {
        ...{ id: "final", by: chief.id, use: "final-checker" },
        requestId: checks.at(-1)!.requestId,
      },
    ],
  },
  [
    ["commit", said(330, commit)],
    ...reviews.map(
      (
        { bot },
        i,
      ): ["review", ReturnType<typeof said> & { findings: number }] => [
        "review",
        {
          ...said(
            320,
            commit,
            i % 3 === 1 ? "A garden without a plant" : undefined,
          ),
          findings: findings.filter((f) => f.botId === bot.id).length,
        },
      ],
    ),
    ["fix", said(300, commitId("c506"))],
    ["open"],
  ],
);

export const tasks = [taken];

export const prs = [pull];

type Work = { bot: Bot; profile: ProfileId; requestId: string; at: string };

const works: Work[] = [
  { bot: gardener, profile: "auto", requestId: id, at: ago(60) },
  ...reviews.map((r) => ({
    ...{ ...r, profile: "reviewer" as const, at: ago(320) },
  })),
  {
    ...{ bot: gardener, profile: "conflict-fixer", requestId: solve },
    at: ago(100),
  },
  ...checks.map(({ answer, requestId }) => ({
    ...{ bot: chief, profile: "final-checker" as const, requestId },
    at: answer!.at,
  })),
];

const workspace = { id: "plants-" + pull.number, name: taken.title };

export const agents = works.map(({ at, bot, profile, requestId }): Agent => ({
  ...{ id: "demo-" + requestId, orchestrator: "paseo", launchId: requestId },
  ...{ canStop: true, canOpen: false, status: "done", updatedAt: at },
  title: agentName({ taskId: taken.id, bot, profile }),
  ...{ provider: bot.settings.provider, account: bot.settings.account },
  ...{ workspace, branch: pull.branch, prNumber: pull.number },
  ...{ prVia: "branch", prRepository: project.repository },
  ...{ branchPRs: [pull.url], taskId: taken.id },
  taskLinks: [{ taskId: taken.id, via: "agent" }],
}));

// Without `workflow`, so that they take no place from the samples of the limits.
export const assignments = works.map(
  ({ at, bot, profile, requestId }): Assignment => ({
    ...{ requestId, projectId: project.id, taskId: taken.id, profile },
    ...{ agentId: "demo-" + requestId, botId: bot.id, createdAt: at },
    ...{ workspaceId: workspace.id, orchestrator: "paseo", status: "started" },
    provider: bot.settings.provider,
    prNumber: profile === "auto" ? undefined : pull.number,
  }),
);
