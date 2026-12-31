import { launchPrompt } from "../../../shared/launch.ts";
import { agentName } from "../../../shared/names.ts";
import { type Activity } from "../../../shared/schema/activity.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { setHarnesses } from "../../../shared/harness.ts";
import {
  type Harness,
  type PluginList,
  type SavedHarness,
} from "../../../shared/schema/harness.ts";
import { type MissingPlugin } from "../../../shared/schema/limits.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type Plan } from "../../../shared/schema/plans.ts";
import {
  type OrchestratorId,
  type Tool,
  type ToolRef,
} from "../../../shared/schema/tools.ts";
import {
  goneTool,
  setToolNames,
  toolItem,
  toolName,
  type ToolNames,
} from "../../../shared/tool-names.ts";
import { ago } from "./basics.ts";
import * as letters from "./splits.ts";
import { project, source, task } from "./roadmaps.ts";

const usual: Tool[] = [
  { id: "claude", name: "Claude" },
  { id: "codex", name: "Codex" },
  // An invented one, whose agents have no known cost.
  { id: "sample", name: "Sample" },
];

// What each orchestrator can start, until the page is loaded again.
export const tools: Record<OrchestratorId, Tool[]> = {
  paseo: usual,
  orca: [
    ...usual,
    {
      ...{ id: "sample-terminal", name: "Sample Terminal" },
      problem:
        "Orca can only open Sample Terminal in a terminal, so Ducky cannot read its answers.",
    },
  ],
};

// It was removed after a plan chose it.
const gone: ToolRef = { orchestrator: "paseo", provider: "sample-old" };

const namesOf = (list: Tool[]) =>
  Object.fromEntries(list.map(({ id, name }) => [id, name]));

export const toolNames: ToolNames = {
  paseo: { ...namesOf(tools.paseo), [gone.provider]: "Sample Old" },
  orca: namesOf(tools.orca),
};

setToolNames(toolNames);

const forager: Bot = {
  ...{ id: crypto.randomUUID(), sourceId: source.id, name: "Forager" },
  ...{ picture: "bird", kind: "implementer", comments: false },
  settings: { orchestrator: "paseo", provider: "sample", account: "sample" },
  instructions: "",
};

export const bots = [forager];

const harvest = task(130, "Note what I harvest", "plants");
const pots = task(131, "Count the empty pots", "plants");

// The bots of the letters that use Codex start with a plugin that nobody installed there.
const custom: Harness = {
  kind: "custom",
  plugins: { codex: "workbench" },
  uses: {
    build: { skill: "build", note: "Keep the change small." },
    design: { skill: "plan" },
  },
};

export const harnesses: SavedHarness[] = [
  { place: letters.source.id, harness: custom },
];

setHarnesses(() => ({ harnesses }));

// What the usual account of this computer has.
export const plugins: PluginList = {
  claude: {
    plugins: [
      { name: "toolbox", skills: ["build", "improve", "plan", "question"] },
    ],
  },
  codex: { plugins: [{ name: "toolbox", skills: ["build", "plan"] }] },
};

// Why a start there waits. Undefined when its plugin has the skill.
export function pluginProblem(
  { account, orchestrator, provider }: ToolRef & { account?: string },
  name: string,
  skill: string,
): { reason: string; plugin: MissingPlugin } | undefined {
  const found = provider === "claude" ? plugins.claude : plugins.codex;
  const known =
    "plugins" in found && found.plugins.find((p) => p.name === name);
  if (known && known.skills.includes(skill)) return;
  const tool = toolName({ orchestrator, provider });
  return known
    ? {
        reason: `The plugin ${name} of ${tool} does not have the skill ${skill}. Update it, or change the harness.`,
        plugin: { name, skill, why: "noSkill", account },
      }
    : {
        reason: `${tool} does not have the plugin ${name} for this account. Install it, or change the harness.`,
        plugin: { name, skill, why: "missing", account },
      };
}

const stamps = task(140, "Count the stamps of a letter", "letters");

const requestId = "40000000-0000-4000-8000-000000000130";
const agentId = "demo-" + requestId;

export const agents: Agent[] = [
  {
    ...{ id: agentId, orchestrator: "paseo", launchId: requestId },
    ...{ canStop: true, canOpen: false, provider: "sample", account: "sample" },
    title: agentName({ taskId: harvest.id, bot: forager, profile: "custom" }),
    workspace: { id: "plants-130", name: harvest.title },
    ...{ status: "running", stage: "Implementing", updatedAt: ago(3) },
    taskId: harvest.id,
    taskLinks: [{ taskId: harvest.id, via: "agent" }],
  },
];

export const assignments: Assignment[] = [
  {
    ...{ requestId, projectId: project.id, taskId: harvest.id, agentId },
    ...{ workspaceId: "plants-130", botId: forager.id, profile: "custom" },
    ...{ orchestrator: "paseo", provider: "sample", status: "started" },
    createdAt: ago(25),
  },
];

const request = {
  requestId: "40000000-0000-4000-8000-000000000131",
  ...{ projectId: project.id, taskId: pots.id, profile: "custom" as const },
  ...{ ...gone, account: "sample-old", includeRelated: false },
  instructions: "Show the number of empty pots under the list.",
};

export const tasks = [harvest, pots, stamps];

const context = { agents: [], errors: {}, prs: [], tasks };

const codex = {
  ...{ orchestrator: "paseo", provider: "codex", account: "codex" },
} as const;

const counting = {
  requestId: "40000000-0000-4000-8000-000000000140",
  ...{ projectId: letters.project.id, taskId: stamps.id },
  ...{ profile: "auto" as const, ...codex, includeRelated: false },
  instructions: "",
};

const lost = pluginProblem(codex, "workbench", "build")!;
const waiting = { ...codex, account: undefined, plugin: lost.plugin };

const since = ago(130);

export const plans: Plan[] = [
  {
    ...{ id: request.requestId, title: pots.title, createdAt: ago(400) },
    condition: { type: "pr", number: 65 },
    awaited: "Remind me to water a plant",
    request: {
      ...request,
      prompt: launchPrompt(request, { ...context, projects: [project] }),
    },
    state: {
      ...{ kind: "waiting", note: goneTool(gone) },
      queue: { since, tool: gone },
    },
  },
  {
    ...{ id: counting.requestId, title: stamps.title, createdAt: ago(300) },
    condition: { type: "pr", number: 65 },
    awaited: "Remind me to water a plant",
    request: {
      ...counting,
      prompt: launchPrompt(counting, {
        ...{ ...context, projects: [letters.project] },
      }),
    },
    state: {
      ...{ kind: "waiting", note: lost.reason },
      queue: { since: ago(90), tool: waiting },
    },
  },
];

export const activity: Activity[] = [
  {
    ...{ id: 131, at: since, kind: "tool-missing" },
    ...{ item: toolItem(gone), title: toolName(gone) },
    detail: goneTool(gone),
  },
  {
    ...{ id: 140, at: ago(90), kind: "tool-missing" },
    ...{ item: toolItem(waiting), title: "Plugin workbench" },
    detail: lost.reason,
  },
];
