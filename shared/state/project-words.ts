// What a project does with its services, its folder and the other computers, in the words of the
// owner.
import { orchestratorNames, type OrchestratorId } from "../schema/tools.ts";

export const toolList = (ids: OrchestratorId[]) =>
  ids.map((id) => orchestratorNames[id]).join(" and ");

const noWork = "Without an agent tool, there is no work to write.";

// What a project without a service of a role still does.
export const withoutAgents = (has: { list: boolean; code: boolean }) => {
  const read = [has.list && "tasks", has.code && "pull requests"].filter(
    (name) => name !== false,
  );
  return (
    "Nothing starts an agent." +
    (read.length
      ? ` You can still read the ${new Intl.ListFormat("en").format(read)}.`
      : "")
  );
};

export const withoutTasks = (agents: boolean) =>
  agents
    ? "You write the title and the text of each piece of work. There are no plans of the Chief of Staff."
    : noWork;

export const withoutCode = (on: string) =>
  `The work ends on ${on}, on its own branch, and you merge it. The bots review in Ducky. There is no pull request and no CI.`;

// The same in short, beside the services of a project.
export const withoutInShort = {
  agents: "Nothing starts an agent.",
  tasks: (agents: boolean) =>
    agents
      ? "You write each piece of work, and there are no plans of the Chief of Staff."
      : noWork,
  code: (on: string) => `The work ends on ${on}, without a pull request or CI.`,
};

export const pauseWords = {
  tasks: "No task is read, and no planned agent starts.",
  code: "Workflows, planned agents and merges wait.",
};

// What a change of the services of a project does.
export const serviceWords = {
  adds: (tools: OrchestratorId[]) =>
    `Ducky adds the folder to ${toolList(tools)}.`,
  leaves: (tools: OrchestratorId[]) =>
    `Agents at work in ${toolList(tools)} stay on the page until they end. Bots and planned agents that use it need another tool.`,
  moves:
    "The bots, the workflow, the history and the worktrees of the project stay.",
  recode:
    "Every project of this folder gets this choice. Work in progress ends in the way that it started.",
  silent: (tools: OrchestratorId[]) =>
    `${toolList(tools)} does not answer now, so nothing can start in this project.`,
  lostList: (service: string) =>
    `The tasks in ${service} need the code there too, so Tasks is None now.`,
};

// What a new project does with its folder.
export const addWords = {
  nothing: "It starts no agent and changes no file of the project.",
  moved: "Ducky uses the main checkout.",
  folderOnly:
    "Ducky adds only the folder. You choose its tasks later, on its card.",
  idle: "A project without an agent tool uses no other place.",
  opens: (tool: string) => `Ducky opens it as a workspace in ${tool}.`,
};

export const harnessWords = {
  name: "Use only letters, numbers, “-”, “_” and “.” in a name.",
  none: "Choose a plugin for one tool.",
  own: "This plugin is for your own conversations.",
  note: "Shorten the sentences, and write each one on one line.",
};

export const computerWords = {
  off: "Ducky asks it nothing while it is off. A command that already runs there finishes. Its work waits until you turn it on.",
  only: "Every agent works on this Mac.",
};
