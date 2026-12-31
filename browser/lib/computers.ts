import { computerOf, hereOn, type ComputerId } from "../../shared/places.ts";
import { type ShownComputer } from "../../shared/schema/computers.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { isTeamId } from "../../shared/schema/team.ts";
import { usesTool } from "../../shared/services.ts";
import { ago, projectProblem, toolsOf } from "./work.ts";

type Known = Pick<Snapshot, "checkouts" | "computers">;

// What the owner calls it. Undefined for this Mac, where nothing says it.
export const nameOf = (
  { checkouts, computers }: Known,
  computer: ComputerId | undefined,
) =>
  computer
    ? ((
        computers?.find((c) => c.id === computer) ??
        checkouts?.find((c) => c.computer === computer)
      )?.name ?? "another computer")
    : undefined;

export const whereName = (data: Known, computer: ComputerId | undefined) =>
  hereOn(nameOf(data, computer));

// Since when the list of a slow computer is. Undefined when it is not slow.
export const slowText = ({ slow }: Pick<ShownComputer, "slow">) =>
  slow && (slow.readAt ? `slow, list from ${ago(slow.readAt)}` : "slow");

// Where an agent is. Undefined for this Mac.
export function placeText(data: Known, computer: ComputerId | undefined) {
  const name = nameOf(data, computer);
  const there = data.computers?.find((c) => c.id === computer);
  const slow = there && slowText(there);
  return name && `On ${name}${slow ? " · " + slow : ""}`;
}

// The folder that an address is about. A path alone does not say where it is.
export function folderQuery(asked: { path?: string; computer?: ComputerId }) {
  const query = new URLSearchParams(
    Object.entries(asked).filter(([, value]) => value),
  ).toString();
  return query && "?" + query;
}

// Where a new work of the project goes, unless the owner says another place.
export const runsOnOf = (
  { checkouts }: Pick<Snapshot, "checkouts">,
  sourceId: string | undefined,
) => checkouts?.find((c) => c.home === sourceId && c.runs)?.computer;

// Where the accounts of a tool are for a bot. Undefined when the tool is on this Mac.
export function accountsOf(
  data: Pick<Snapshot, "checkouts" | "computers" | "notHere">,
  sourceId: string,
  tool: OrchestratorId,
): ComputerId | undefined {
  if (!data.notHere?.includes(tool)) return;
  // A team runs nowhere by itself.
  return isTeamId(sourceId)
    ? data.computers?.find((c) => c.state === "ready" && c.tools.includes(tool))
        ?.id
    : runsOnOf(data, sourceId);
}

// "this Mac", or the name of the computer where the project runs.
export const placeName = (
  data: Known,
  { sourceId }: Pick<DuckyProject, "sourceId">,
) => whereName(data, runsOnOf(data, sourceId));

// The computers that have a folder of the project, this Mac first.
export const placesOf = (
  { checkouts = [] }: Pick<Snapshot, "checkouts">,
  sourceId: string,
): (ComputerId | undefined)[] => [
  ...(computerOf(sourceId) ? [] : [undefined]),
  ...checkouts.filter((c) => c.home === sourceId).map((c) => c.computer),
];

// The main folder of the project on each computer.
export const rootsOf = (
  { checkouts = [] }: Pick<Snapshot, "checkouts">,
  sourceId: string,
) => [
  sourceId,
  ...checkouts.filter((c) => c.home === sourceId).map((c) => c.root),
];

// The tools that can start work of the project there. `undefined` is this Mac.
export function toolsAt(
  data: Snapshot,
  project: Pick<DuckyProject, "sourceId" | "services">,
  computer: ComputerId | undefined,
): OrchestratorId[] {
  const { sourceId } = project;
  // Its list is about the place where it runs.
  if (computer === runsOnOf(data, sourceId))
    return toolsOf(data, sourceId, project);
  const there = data.computers?.find((c) => c.id === computer);
  const tools = !computer
    ? orchestratorId.options.filter((id) => !data.errors[id])
    : there?.state === "ready"
      ? there.tools
      : [];
  return tools.filter((id) => usesTool(project, id));
}

// Why no form can start an agent of the project. While the computer where it runs does not
// answer, the form opens for another one that has the project.
export function formProblem(
  project: Pick<DuckyProject, "id" | "services" | "sourceId"> | undefined,
  data: Snapshot,
) {
  const problem = projectProblem(project, data);
  if (!problem || !project) return problem;
  const usual = runsOnOf(data, project.sourceId);
  const { state } = data.computers?.find((c) => c.id === usual) ?? {};
  return state &&
    state !== "ready" &&
    placesOf(data, project.sourceId).some(
      (computer) =>
        computer !== usual && toolsAt(data, project, computer).length,
    )
    ? undefined
    : problem;
}

// What a click names while a project gets its folder on another computer.
export const onClone = (sourceId: string) => ["Clone:" + sourceId];

// Why nothing can be asked to an agent of this tool now.
export function toolProblem(
  tool: OrchestratorId,
  overview: Snapshot,
  // Absent for this Mac.
  computer?: ComputerId,
) {
  // Its answer on this Mac says nothing about the one there.
  const there = overview.computers?.find((c) => c.id === computer);
  const isSilent = computer
    ? there?.state !== "ready"
    : !!overview.errors[tool];
  const name = computer
    ? (there?.name ?? "Its computer")
    : orchestratorNames[tool];
  return isSilent ? `${name} does not answer now.` : undefined;
}

export const agentProblem = (
  { id, orchestrator }: Pick<Agent, "id" | "orchestrator">,
  overview: Snapshot,
) => toolProblem(orchestrator, overview, computerOf(id));
