// What a decision reads before it starts, sends or merges: one project, as it is now.
import { type LinkedProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { findLinked } from "./linked.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { share, type Changes } from "./refresh.ts";
import { Refusal } from "./refusal.ts";
import { why } from "./refreshes.ts";
import { type Projects } from "./services.ts";

export type ProjectRead = {
  project: LinkedProject;
  // This project's folders only.
  catalog: Catalog;
  data: Snapshot;
};

export function createProjectRead({
  projects,
  directory,
  projectSnapshot,
  changes,
}: {
  projects: Projects;
  directory: Directory;
  // The strict one: a list that fails is not replaced by an older one.
  projectSnapshot: (
    project: LinkedProject,
    catalog: Catalog,
  ) => Promise<Snapshot>;
  changes: Changes;
}) {
  async function read(id: string): Promise<ProjectRead> {
    const catalog = await directory(undefined, undefined, [id]);
    const project = findLinked(projects, catalog, id);
    if ("status" in project)
      throw new Refusal(project.status, project.body.error);
    return { project, catalog, data: await projectSnapshot(project, catalog) };
  }
  // Calls for the same project in one check share one read, until something changes.
  const shared = new Map<string, () => Promise<ProjectRead>>();
  // It throws when it cannot read.
  function readProject(id: string) {
    let recent = shared.get(id);
    if (!recent) {
      recent = share(
        () => why.run({ kind: "decision", projectId: id }, () => read(id)),
        changes,
        { kept: true },
      ).recent;
      shared.set(id, recent);
    }
    return recent();
  }
  // A new check reads again.
  return Object.assign(readProject, { newCheck: () => shared.clear() });
}

export type ReadProject = (id: string) => Promise<ProjectRead>;
