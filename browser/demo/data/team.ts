import { outcomeOf } from "../../../shared/follow.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type ProjectLimits } from "../../../shared/schema/limits.ts";
import { type ReviewRule } from "../../../shared/schema/rules.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import {
  teamId,
  type NamedTeam,
  type TeamRequest,
} from "../../../shared/schema/team.ts";
import { author, type Workflow } from "../../../shared/schema/workflows.ts";
import { withLessons } from "../../../shared/team-lessons.ts";
import { withServices } from "../../../shared/services.ts";
import { serverFacts } from "../facts.ts";
import { owner } from "./basics.ts";
import { work } from "./folders.ts";
import * as songs from "./reviews.ts";
import * as second from "./second-team.ts";
import { accepted } from "./team-lessons.ts";

const claude = {
  orchestrator: "paseo",
  account: "claude",
  provider: "claude",
} as const;

const bot = (name: string, more: Partial<Bot>): Bot => ({
  id: crypto.randomUUID(),
  ...{ sourceId: teamId, name, picture: "bird", kind: "implementer" },
  ...{ settings: claude, instructions: "", comments: false },
  ...more,
});

const reader = bot("Reader", {
  ...{ picture: "cat", kind: "reviewer", comments: true },
  instructions: "Say what breaks first, then what is only a question.",
});

const keeper = bot("Keeper", {
  ...{ picture: "shell", kind: "reviewer", comments: true },
  instructions: "Look only at the data that this change can lose.",
});

const judge = bot("Judge", { picture: "dog", kind: "chief" });

const builder = bot("Builder", {
  settings: {
    ...{ orchestrator: "paseo", account: "codex", provider: "codex" },
    ...{ model: "demo-codex", reasoning: "high" },
  },
  instructions: withLessons("Keep each change small.", [accepted.text]),
});

// Recipes has an Architect with this name.
const sage = bot("Sage", {
  ...{ picture: "rabbit", kind: "documenter" },
  instructions: "Write short sentences.",
});

// Only Orca has its account, and some projects are only in Paseo.
const helper = bot("Helper", {
  ...{ picture: "duck", kind: "assistant", createsIssues: true },
  settings: { orchestrator: "orca", account: "system", provider: "claude" },
});

export const bots = [builder, reader, keeper, judge, sage, helper];

export const workflow: Workflow = {
  ...{ sourceId: teamId, on: true, openPR: true },
  ...{ review: [reader.id, keeper.id], fix: author, final: judge.id },
};

export const rules: ReviewRule[] = [
  { sourceId: teamId, botId: keeper.id, files: ["server/", "*.sql"] },
];

export const limits: ProjectLimits = { sourceId: teamId, reviewers: 4 };

// A project that follows My team in everything.
export const source: SourceProject = {
  orchestrators: ["paseo", "orca"],
  id: work + "/poems",
  name: "Poems",
  repository: owner + "/poems",
  workspaceCount: 1,
  workspaces: [{ id: "ws-10", name: "Main" }],
};

export const project: DuckyProject = withServices({
  id: "poems",
  sourceId: source.id,
  workspaceId: "ws-10",
  workspaceName: "Main",
  tasks: { tracker: "github" },
  name: "poems",
  repository: source.repository!,
});

const [drummer, listener, tuner] = songs.bots;
const { id: sourceId } = songs.source;

const requests: TeamRequest[] = [
  {
    type: "follow",
    team: teamId,
    projects: [
      { sourceId: source.id, bots: bots.map((b) => ({ from: b.id })) },
      // Songs keeps the bots and the workflow that it had, and leaves one out.
      {
        sourceId,
        bots: [
          { from: builder.id, id: drummer.id, keep: true },
          { from: reader.id, id: listener.id, keep: true },
          { from: keeper.id, id: tuner.id, keep: true },
          { from: judge.id, keep: true },
          { from: sage.id },
          { from: helper.id },
        ],
        ownWorkflow: true,
      },
    ],
  },
  {
    ...{ type: "more", sourceId, bot: sage.id },
    more: "The words of a song are in `lyrics`.",
  },
  second.request,
];

export const teams: NamedTeam[] = [
  { id: teamId, name: "My team" },
  second.team,
];

// The projects that follow a team, as the server saved them.
export const withFollowers = (data: Snapshot): Snapshot =>
  requests.reduce((before, request) => {
    const outcome = outcomeOf(request, before, serverFacts(before));
    if ("problem" in outcome) throw new Error(outcome.problem);
    return { ...before, ...outcome.after };
  }, data);
