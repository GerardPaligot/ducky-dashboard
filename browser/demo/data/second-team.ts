// A second team, for the projects of a client. Its bots use another account than My team.
import { type Bot } from "../../../shared/schema/bots.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import {
  type NamedTeam,
  type TeamRequest,
} from "../../../shared/schema/team.ts";
import { author, type Workflow } from "../../../shared/schema/workflows.ts";
import { withServices } from "../../../shared/services.ts";
import { work } from "./folders.ts";

export const team: NamedTeam = {
  id: "team-5b0f7c1e-3a52-4d0c-9a4e-6f2b8d1c7e90",
  name: "Client work",
};

const { id: sourceId } = team;

const bot = (name: string, more: Partial<Bot>): Bot => ({
  id: crypto.randomUUID(),
  ...{ sourceId, name, picture: "bird", kind: "implementer" },
  settings: {
    ...{ orchestrator: "paseo", provider: "claude" },
    account: "claude-personal",
  },
  ...{ instructions: "", comments: false },
  ...more,
});

const mason = bot("Mason", {
  picture: "turtle",
  instructions: "Follow the style guide of the client.",
});

const lens = bot("Lens", {
  ...{ picture: "fish", kind: "reviewer", comments: true },
});

const arbiter = bot("Arbiter", { picture: "panda", kind: "chief" });

const scribe = bot("Scribe", { picture: "snail", kind: "documenter" });

const desk = bot("Desk", { picture: "squirrel", kind: "assistant" });

// One reviewer less than My team.
export const bots = [mason, lens, arbiter, scribe, desk];

export const workflow: Workflow = {
  ...{ sourceId, on: true, openPR: true },
  ...{ review: [lens.id], fix: author, final: arbiter.id },
};

export const source: SourceProject = {
  orchestrators: ["paseo"],
  id: work + "/invoices",
  name: "Invoices",
  repository: "client/invoices",
  workspaceCount: 1,
  workspaces: [{ id: "ws-20", name: "Main" }],
};

export const project: DuckyProject = withServices({
  id: "invoices",
  sourceId: source.id,
  workspaceId: "ws-20",
  workspaceName: "Main",
  tasks: { tracker: "github" },
  name: "invoices",
  repository: source.repository!,
});

export const request: TeamRequest = {
  ...{ type: "follow", team: team.id },
  projects: [{ sourceId: source.id, bots: bots.map((b) => ({ from: b.id })) }],
};
