import { countFindings } from "../../../shared/local.ts";
import { agentName } from "../../../shared/names.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type LocalFinding } from "../../../shared/schema/local.ts";
import { type PR } from "../../../shared/schema/pulls.ts";
import { author } from "../../../shared/schema/workflows.ts";
import { ago, commitId } from "./basics.ts";
import { withReports } from "./reports.ts";
import { drummer, link, project, pullFor, reviews, task } from "./reviews.ts";

// A finished task that only an Architect reviewed, with a finding in each of its parts.
const id = "90000000-0000-4000-8000-000000000008";
const taken = task(68, "Share a list of songs");
const number = 74;
const [commit, fixed] = [commitId("c068"), commitId("ab68")];
const [review, fix] = [crypto.randomUUID(), crypto.randomUUID()];

// It left the team since, so no other page has it.
const arranger: Bot = {
  ...drummer,
  ...{ id: crypto.randomUUID(), name: "Arranger", picture: "turtle" },
  ...{ kind: "architect", deleted: true },
};

export const bots = [arranger];

const findings = (
  [
    {
      ...{ type: "fix", kind: "bug", part: "architecture" },
      ...{ file: "app/share/link.ts", line: 22 },
      text: "The page and the server both decide when a link ends, so an old link can still look open.",
      proof: {
        way: "code",
        how: "A link of 8 days: the page allows 14 days, and server/share.ts allows 7.",
        result: "The page shows the link, and the server refuses it.",
      },
      answer: { kind: "fixed", at: ago(52), commit: fixed },
    },
    {
      ...{ type: "refactor", kind: "improvement", part: "simplicity" },
      ...{ file: "app/share/copy.ts", line: 5, toRead: true },
      text: "Remove copyText and use copy from app/lib, about 14 lines less. The removal was not tried.",
    },
    {
      ...{ type: "docs", kind: "improvement", part: "documentation" },
      ...{ file: "docs/share.md", line: 9, toRead: true },
      text: "The page still says that a link never ends. Write that it ends after 7 days.",
    },
  ] satisfies Partial<LocalFinding>[]
).map((finding, i): LocalFinding => ({
  ...{ ...finding, id: `${review}.${i + 1}`, runId: id, reviewer: review },
  ...{ botId: arranger.id, at: ago(56), commit },
}));

reviews.set(id, {
  reviews: [{ id: review, runId: id, botId: arranger.id, at: ago(56), commit }],
  findings,
});

export const run = withReports(
  {
    ...{ id, projectId: project.id, taskId: taken.id, title: taken.title },
    ...{ botId: drummer.id, createdAt: ago(95), seen: true },
    pull: { number, url: link(number) },
    state: { kind: "ready", at: ago(45), open: 0, fixed: true },
    result: { open: 0, fixed: true },
    local: {
      ...countFindings(findings),
      correcting: 0,
      queued: 0,
      commit,
      sends: [fix],
    },
    steps: [
      { id: "code", by: drummer.id, requestId: id },
      { id: "commit", by: author, requestId: crypto.randomUUID() },
      {
        ...{ id: "review", by: arranger.id, use: "architecture-reviewer" },
        ...{ requestId: review, review: "done" },
      },
      { id: "fix", by: author, requestId: fix },
      { id: "open", by: author, requestId: crypto.randomUUID() },
    ],
  },
  [
    [
      "review",
      {
        ...{ at: ago(56), commit, findings: findings.length },
        checked: [
          {
            what: "The change since the default branch",
            how: "Read each changed file and who uses it",
            result: "3 findings",
          },
        ],
        notChecked: [],
        parts: [
          {
            ...{ part: "architecture", leftOut: 0 },
            checked: "The rules in AGENTS.md, and who decides about a link",
          },
          {
            ...{ part: "simplicity", leftOut: 2 },
            checked: "The new functions, compared with app/lib",
          },
          {
            ...{ part: "documentation", leftOut: 0 },
            checked: "README.md and the pages in docs about sharing",
          },
        ],
      },
    ],
  ],
);

export const tasks = [taken];

// It waits for the review of somebody else.
export const prs: PR[] = [
  { ...pullFor(number, taken), mergeState: "approval", updatedAt: ago(45) },
];

const workspace = { id: "songs-68", name: taken.title };

const works = [
  { bot: drummer, profile: "auto" as const, requestId: id, at: ago(60) },
  {
    ...{ bot: arranger, profile: "architecture-reviewer" as const },
    ...{ requestId: review, at: ago(56) },
  },
];

export const agents = works.map(({ at, bot, profile, requestId }): Agent => ({
  ...{ id: "demo-" + requestId, orchestrator: "paseo", launchId: requestId },
  ...{ canStop: true, canOpen: false, status: "done", updatedAt: at },
  title: agentName({ taskId: taken.id, bot, profile }),
  ...{ provider: "claude", account: "claude", workspace },
  ...{ branch: workspace.id, prNumber: number, prVia: "branch" },
  ...{ prRepository: project.repository, branchPRs: [link(number)] },
  ...{ taskId: taken.id, taskLinks: [{ taskId: taken.id, via: "agent" }] },
}));

// Without `workflow`, so that they take no place from the samples of the limits.
export const assignments = works.map(
  ({ at, bot, profile, requestId }): Assignment => ({
    ...{ requestId, projectId: project.id, taskId: taken.id, profile },
    ...{ agentId: "demo-" + requestId, botId: bot.id, createdAt: at },
    ...{ workspaceId: workspace.id, orchestrator: "paseo", status: "started" },
    provider: "claude",
  }),
);
