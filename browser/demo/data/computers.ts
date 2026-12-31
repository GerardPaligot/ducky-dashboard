import { launchPrompt } from "../../../shared/launch.ts";
import { agentName } from "../../../shared/names.ts";
import { agentOn, placeOn } from "../../../shared/places.ts";
import { type Account } from "../../../shared/schema/accounts.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import {
  type ComputerList,
  type ShownCheckout,
  type ShownComputer,
} from "../../../shared/schema/computers.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type Plan } from "../../../shared/schema/plans.ts";
import {
  type DuckyProject,
  type SourceProject,
} from "../../../shared/schema/projects.ts";
import { type Provider, type Tool } from "../../../shared/schema/tools.ts";
import { withServices } from "../../../shared/services.ts";
import { ago } from "./basics.ts";
import { type SampleFolder, work } from "./folders.ts";
import { task } from "./roadmaps.ts";

// The project of this file runs on the first one. The second one does not answer. The last one
// joined with a link, and is off.
const desktop = "computer-0a1b2c3d";
const laptop = "computer-4e5f6a7b";

export const saved: ComputerList["computers"] = [
  {
    ...{ id: desktop, name: "Studio", ssh: "studio", on: true, paseo: true },
    state: "ready",
    items: ["Paseo", "Git", "GitHub", "Agent tools", "Files"].map((what) => ({
      ...{ what, ok: true },
    })),
  },
  {
    ...{ id: laptop, name: "Old laptop", ssh: "old-laptop", on: true },
    ...{ paseo: true, state: "away" },
    reason: "Old laptop cannot be reached. It is off, or not on the network.",
  },
  {
    ...{ id: "computer-8c9d0e1f", name: "Mac mini", on: false, paseo: true },
    ...{ pairing: "sample-pairing-mini00", state: "off" },
  },
];

// The pairing that leads to the first one. Every other one leads to another computer.
export const pairingThere = "sample-pairing-studio0";

export const pairings: ComputerList["pairings"] = [
  { id: "sample-pairing", name: "Garage" },
];

export const computers: ShownComputer[] = [
  { id: desktop, name: "Studio", state: "ready", tools: ["paseo"] },
  {
    ...{ id: laptop, name: "Old laptop", state: "away", tools: ["paseo"] },
    reason: "Old laptop cannot be reached. It is off, or not on the network.",
    ...{ readAt: ago(3000), awaySince: ago(3000) },
  },
];

// Its own tools and accounts, never those of the Mac.
export const toolsThere: Tool[] = [
  { id: "claude", name: "Claude" },
  { id: "codex", name: "Codex" },
];

export const accountsThere: Record<Provider, Account[]> = {
  claude: [
    {
      ...{ id: "claude-studio", name: "Claude (Studio)" },
      ...{ usable: true, usual: true },
    },
    { id: "claude-shared", name: "Claude (Shared)", usable: true },
  ],
  codex: [
    {
      ...{ id: "codex-studio", name: "Codex (Studio)" },
      ...{ usable: true, usual: true },
    },
  ],
};

// The one of Paseo on the Mac that is also there, by its ID on the Mac.
export const sameThere: Record<string, string> = { claude: "claude-studio" };

// The ones that the owner allowed in place of another, until the page is loaded again.
export const allowedThere: Record<string, string> = {
  "claude-personal": "claude-shared",
};

export const homeThere = "/work/home";

// What the first one has beside the projects of Ducky. The folders of `folders.ts` are on the
// Mac.
export const foldersThere: SampleFolder[] = [
  { id: placeOn(desktop, homeThere) },
  { id: placeOn(desktop, homeThere + "/music") },
  {
    id: placeOn(desktop, homeThere + "/observatory"),
    ...{ git: true, repository: "example/observatory" },
  },
];

export const source: SourceProject = {
  orchestrators: ["paseo"],
  id: work + "/lighthouse",
  name: "Lighthouse",
  repository: "example/lighthouse",
  workspaceCount: 1,
  workspaces: [{ id: "ws-14", name: "Main" }],
};

export const project: DuckyProject = withServices({
  ...{ id: "lighthouse", sourceId: source.id },
  ...{ workspaceId: "ws-14", workspaceName: "Main" },
  ...{ tasks: { tracker: "github" }, name: "lighthouse" },
  repository: source.repository!,
});

export const checkoutOn = (
  { id: computer, name }: Pick<ShownComputer, "id" | "name">,
  home: string,
  folder: string,
  runs = false,
): ShownCheckout => ({
  ...{ home, computer, name, runs },
  root: placeOn(computer, homeThere + folder),
});

export const checkouts = [
  checkoutOn(computers[0], source.id, "/ducky/lighthouse", true),
  checkoutOn(computers[1], source.id, "/ducky/lighthouse"),
];

const keeper: Bot = {
  ...{ id: crypto.randomUUID(), sourceId: source.id, name: "Keeper" },
  ...{ picture: "turtle", kind: "implementer", comments: false },
  settings: { orchestrator: "paseo", provider: "claude", account: "claude" },
  instructions: "",
};

export const bots = [keeper];

const lamp = task(7, "Turn the lamp on at sunset", "lighthouse");
const fog = task(8, "Sound the horn in the fog", "lighthouse");

export const tasks = [lamp, fog];

const requestId = "50000000-0000-4000-8000-000000000007";
const agentId = agentOn(desktop, "demo-" + requestId);
const worktree = placeOn(desktop, homeThere + "/worktrees/lamp");

export const agents: Agent[] = [
  {
    ...{ id: agentId, orchestrator: "paseo", launchId: requestId },
    ...{ canStop: true, canOpen: false, provider: "claude" },
    account: "claude-studio",
    title: agentName({ taskId: lamp.id, bot: keeper, profile: "custom" }),
    workspace: { id: worktree, name: lamp.title },
    ...{ cwd: worktree, branch: "lamp-at-sunset" },
    ...{ status: "running", stage: "Implementing", updatedAt: ago(4) },
    taskId: lamp.id,
    taskLinks: [{ taskId: lamp.id, via: "agent" }],
  },
];

export const assignments: Assignment[] = [
  {
    ...{ requestId, projectId: project.id, taskId: lamp.id, agentId },
    ...{ workspaceId: worktree, botId: keeper.id, profile: "custom" },
    ...{ orchestrator: "paseo", provider: "claude", status: "started" },
    ...{ computer: desktop, createdAt: ago(35) },
  },
];

const request = {
  requestId: "50000000-0000-4000-8000-000000000008",
  ...{ projectId: project.id, taskId: fog.id, profile: "custom" as const },
  ...{ orchestrator: "paseo" as const, provider: "claude" },
  ...{ account: "claude-old", includeRelated: false, computer: laptop },
  instructions: "Start with a short sound.",
};

const known = { agents: [], errors: {}, prs: [], tasks, projects: [project] };

export const plans: Plan[] = [
  {
    ...{ id: request.requestId, title: fog.title, createdAt: ago(3100) },
    condition: { type: "pr", number: 3 },
    awaited: "Paint the tower",
    request: { ...request, prompt: launchPrompt(request, known) },
    state: {
      ...{ kind: "waiting", note: "Old laptop does not answer." },
      queue: { since: ago(2950), computer: laptop },
    },
  },
];
