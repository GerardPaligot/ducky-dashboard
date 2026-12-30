import { computerOf, type ComputerId } from "../shared/places.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Projects } from "./services.ts";
import { type Stores } from "./storage/index.ts";

// `sourceId` is the first folder of a project, and the key of its settings, limits and history.
// Git, the files and the agent tools need the folder on the computer of the work instead.

// Absent for this Mac, as in a launch.
export type Where = { computer?: ComputerId };

type Known = Pick<Projects, "checkoutsOf">;
type Works = Known & Pick<Projects, "assignment">;

type Folder = Pick<DuckyProject, "sourceId">;

// Where the project runs, for what has no launch yet.
export const runsOn = (projects: Known, { sourceId }: Folder): Where => ({
  computer: projects.checkoutsOf(sourceId).find((c) => c.runs)?.computer,
});

// Undefined when the project has no folder there.
export function checkoutAt(
  projects: Known,
  project: Folder & Partial<Pick<DuckyProject, "workspaceId">>,
  { computer }: Where = runsOn(projects, project),
) {
  const { sourceId, workspaceId = sourceId } = project;
  if (!computer)
    return computerOf(sourceId)
      ? undefined
      : { root: sourceId, workspace: workspaceId };
  const found = projects
    .checkoutsOf(sourceId)
    .find((c) => c.computer === computer);
  // Only one that was added from there can have another workspace than its main checkout.
  return (
    found && {
      root: found.root,
      workspace: found.root === sourceId ? workspaceId : found.workspaceId,
    }
  );
}

export const noFolder =
  "This project has no folder on the computer of this work.";

// The project with its folder there, or what to answer without one.
export function located<P extends DuckyProject>(
  projects: Known,
  project: P,
  where?: Where,
):
  | (P & Where & { root: string; workspace: string })
  | { status: number; body: { error: string } } {
  const at = where ?? runsOn(projects, project);
  const found = checkoutAt(projects, project, at);
  return found
    ? { ...project, ...found, computer: at.computer }
    : { status: 409, body: { error: noFolder } };
}

// The folder of the project there. Throws without one, because no other folder is right.
export function rootAt(projects: Known, project: Folder, where?: Where) {
  const found = checkoutAt(projects, project, where);
  if (!found) throw Error(noFolder);
  return found.root;
}

// The computer of a workflow, a design, a result or an agent, which its launch says. Without a
// launch yet, the work goes where the project runs.
export const whereIs = (
  projects: Works,
  project: Folder,
  id: string | undefined,
): Where => (id && projects.assignment(id)) || runsOn(projects, project);

export const computerOfWork = (projects: Works, id: string) =>
  projects.assignment(id)?.computer;

// The same for a design whose builder did not start, which works where its designer did.
export const whereOfWork = (
  {
    designs,
    projects,
  }: {
    designs: Pick<Stores["designs"], "ofWork">;
    projects: Pick<Stores["projects"], "assignment">;
  },
  work: string,
): Where | undefined =>
  whereOf(projects, work) ?? whereOf(projects, designs.ofWork(work)?.id);

export const rootOfWork = (
  projects: Works,
  project: Folder,
  id: string | undefined,
) => rootAt(projects, project, whereIs(projects, project, id));

export type Rooted<P = DuckyProject> = P & { root: string };

// The project with the folder of this work.
export const rooted = <P extends Folder>(
  projects: Works,
  project: P,
  id: string | undefined,
): Rooted<P> => ({ ...project, root: rootOfWork(projects, project, id) });

// Where a launch is, for a question about its project. Undefined without a launch, and the
// answer is then about the place where the project runs.
export const whereOf = (
  projects: Pick<Projects, "assignment">,
  id: string | undefined,
): Where | undefined => {
  const launch = id ? projects.assignment(id) : undefined;
  return launch && { computer: launch.computer };
};

// The first folder of the project that has this folder, for its settings.
export const homeOf = (projects: Pick<Projects, "checkouts">, root: string) =>
  projects.checkouts().find((c) => c.root === root)?.home ?? root;

// Every folder of the project, with that of this Mac first.
export const rootsOf = (projects: Known, { sourceId }: Folder) => [
  ...new Set([sourceId, ...projects.checkoutsOf(sourceId).map((c) => c.root)]),
];
