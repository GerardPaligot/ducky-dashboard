// What adding a folder to Ducky means: what it chooses at first, and what the choices make.
// The page and the command use the same rules.
import { tasksIn } from "../services/index.ts";
import { folderRepository } from "../services/none/index.ts";
import { type FolderCheck } from "./schema/folders.ts";
import { workspaceTitle, type ProjectRequest } from "./schema/projects.ts";
import { type FoundList, type TaskSource } from "./schema/tasks.ts";
import { type OrchestratorId } from "./schema/tools.ts";
import {
  hasList,
  sameSource,
  shortName,
  suggestedTracker,
  withoutList,
  type Tracker,
} from "./tasks.ts";

// An empty list is no choice yet.
export type Tools = OrchestratorId[] | "none";

export const toolsIn = (chosen: Tools) => (chosen === "none" ? [] : chosen);

type Projects = Parameters<typeof suggestedTracker>[2];

export const movedWords = {
  inside: "The folder that you chose is inside this repository.",
  worktree: "The folder that you chose is a worktree of this repository.",
};

export const nameFor = ({ name, repository }: FolderCheck) =>
  repository ? shortName(repository) : name;

// The repository of the project, with or without a code service.
export const homeFor = ({ id, repository }: FolderCheck, code: boolean) =>
  code && repository ? repository : folderRepository(id);

const keptLinks = ({ links }: Pick<FolderCheck, "links">) =>
  links.filter((l) => !l.gone);

// Those that have the folder, or a tool that can get it.
export function firstTools(
  { tools }: Pick<FolderCheck, "tools">,
  choose: (open: OrchestratorId[]) => OrchestratorId,
): OrchestratorId[] {
  const known = tools.filter((t) => t.known).map((t) => t.id);
  const open = tools.filter((t) => !t.problem).map((t) => t.id);
  return known.length || !open.length ? known : [choose(open)];
}

// Whether a project of this folder keeps its code here already.
export const isAlone = ({ links }: Pick<FolderCheck, "links">) =>
  links.some((l) => l.code === "none");

// The service of its tasks. "none" adds only the folder.
export function firstTracker(
  folder: FolderCheck,
  code: boolean,
  projects: Projects,
): Tracker | "none" {
  const kept = keptLinks(folder);
  // The links of a removed project come back. Without a tool, the project needs one, not
  // more tasks.
  if (folder.added ? !folder.tools.some((t) => t.known) : kept.length)
    return "none";
  const taken = kept.map((l) => l.tasks);
  return code || taken.some((tasks) => !hasList({ tasks }))
    ? suggestedTracker(homeFor(folder, code), taken, projects)
    : // Nothing says which list a folder without a code service could have.
      withoutList(folder.id).tracker;
}

const { tracker: own } = withoutList("");

// The tasks of a project, or undefined while the owner must still choose a list. Its own form
// says it for a list that the commands of the owner read.
export function chosenTasks(
  tracker: Tracker,
  list: Pick<FoundList, "id" | "kind"> | undefined,
  sourceId: string,
): TaskSource | undefined {
  if (tracker === own) return withoutList(sourceId);
  const { commands, lists } = tasksIn({ tracker });
  if (commands) return;
  if (!lists) return { tracker };
  return list && { tracker, kind: list.kind, id: list.id };
}

export type Workspace = "main" | "new" | "existing";

export type Choices = {
  // A newer check can have other tools.
  folder: FolderCheck;
  wanted: Tools;
  tracker: Tracker | "none";
  // Absent while the owner must still choose the list.
  tasks?: TaskSource;
  code: boolean;
  placed: Workspace;
  // The one that exists already.
  workspace?: string;
  // The one to make, and its tool.
  name: string;
  toolFor(usable: OrchestratorId[]): OrchestratorId;
};

// What the choices of the owner mean, and why they cannot work.
export function addingFor({
  code,
  folder,
  name: given,
  placed,
  tasks,
  toolFor,
  tracker,
  wanted,
  workspace,
}: Choices) {
  const { added, links, tools, workspaces } = folder;
  const name = given.trim();
  const known = tools.filter((t) => t.known).map((t) => t.id);
  const kept = keptLinks(folder);
  // A removed project without an agent tool comes back as it was. Any other one only needs
  // its folder.
  const returning =
    !added && tracker === "none" && kept.every((l) => l.agents === "none")
      ? kept.at(0)
      : undefined;
  const idle = !!returning || (tracker !== "none" && wanted === "none");
  // A folder without tasks has every tool that knows it.
  const own = idle
    ? []
    : tracker === "none"
      ? [...new Set([...known, ...toolsIn(wanted)])]
      : toolsIn(wanted);
  const missing = tools.filter((t) => !t.known && own.includes(t.id));
  const adding = missing.map((t) => t.id);
  const usable = tools
    .filter((t) => own.includes(t.id) && !t.problem)
    .map((t) => t.id);
  const linked = tasks && links.find((l) => sameSource(l.tasks, tasks));
  // Linking the same tasks again can use the place that they had.
  const mainFree = !links.some(
    (l) => l.workspaceId === folder.id && !(l === linked && l.gone),
  );
  const others = workspaces.filter(
    (w) => w.id !== folder.id && !links.some((l) => l.workspaceId === w.id),
  );
  // Other tasks can have the main checkout.
  const place: Workspace = idle
    ? "main"
    : placed === "main" && !mainFree
      ? "new"
      : placed;
  const builder = toolFor(usable);
  const alive = !!linked && !linked.gone;
  const conflict = alive
    ? tasksIn(linked.tasks).taken.chosen
    : tasks && idle && !mainFree
      ? "The main checkout has other tasks, and a project without an agent tool needs it. Choose an agent tool."
      : !tasks || place !== "new"
        ? undefined
        : workspaces.some((w) => w.name === name)
          ? "Use the existing workspace or enter a new name."
          : name && !workspaceTitle.safeParse(name).success
            ? "Enter a workspace name of 120 characters at most that does not start with a hyphen."
            : undefined;
  const silent = missing.filter((t) => t.problem);
  // What Ducky saves about a project beside its folder.
  const linkOf = (tasks: TaskSource) => ({
    ...{ tasks, code: code ? undefined : ("none" as const) },
    agents: idle ? ("none" as const) : undefined,
  });
  const request: ProjectRequest = {
    sourceId: folder.id,
    orchestrators: tasks ? own : adding,
    ...(returning && {
      ...linkOf(returning.tasks),
      workspaceId: returning.workspaceId,
    }),
    ...(tasks && {
      ...linkOf(tasks),
      ...(place === "new"
        ? { workspaceName: name, orchestrator: builder }
        : { workspaceId: place === "main" ? folder.id : (workspace ?? "") }),
    }),
  };
  return {
    ...{ adding, alive, builder, conflict, idle, mainFree, missing, name },
    ...{ others, own, place, request, returning, silent, usable },
    // `more` is for a folder that gets something else, such as a team.
    isReady: (more = false) =>
      !conflict &&
      !silent.length &&
      (idle || !!usable.length) &&
      (tasks
        ? place === "main" ||
          (place === "new"
            ? !!name && usable.includes(builder)
            : others.some((w) => w.id === workspace))
        : tracker === "none" && (!added || adding.length > 0 || more)),
  };
}

export const newWorkspace = ({
  code,
  mainFree,
  tool,
}: {
  code: boolean;
  mainFree: boolean;
  tool: string;
}) =>
  `${mainFree ? "" : "The main checkout has other tasks. "}Ducky creates it from ${
    code ? "origin/HEAD" : "the default branch of this folder"
  } with ${tool}, which may run the setup commands of the repository.`;

export const silentTool = (problem: string | undefined, tool: string) =>
  `${problem} Wait for ${tool}, or do not add the project there.`;

// What removing a folder from Ducky does, and what it leaves.
export const leavingWords = {
  work: "Its running agents continue, but Ducky does not show them any more. Its planned agents and workflows do not start any more.",
  kept: (services: string[], code: string) =>
    `The folder, ${services.join(", ")} and ${code} do not change.`,
  back: (team?: string) =>
    "Add the folder again to get its links, bots, workflow and history back, but not its stars." +
    (team
      ? ` It does not follow ${team} any more, until you choose it again.`
      : ""),
};
