// The catalogs of the agent tools and Git that the pages are built from, each with the
// folders that it asks Git about.
import { dirname } from "node:path";
import { type ProjectPulls } from "../shared/schema/known.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { hasCode } from "../shared/tasks.ts";
import { tasksAtWork } from "./at-work.ts";
import { findLinked } from "./linked.ts";
import { rootsOf } from "./located.ts";
import { type Catalog, type Scoped } from "./orchestrators/index.ts";
import { share } from "./refresh.ts";
import { why, type Why } from "./refreshes.ts";
import { type Services } from "./services.ts";
import { type Stores } from "./storage/index.ts";
import { type Touch } from "./touched.ts";

export function foldersOf(projects: Stores["projects"]) {
  // The folders of these projects, or what the agents of the tools say is at work.
  const rootsFor = (ids: Iterable<string>) => {
    const wanted = new Set(ids);
    return new Set(
      projects
        .all()
        .filter((p) => wanted.has(p.id))
        .flatMap((p) => rootsOf(projects, p)),
    );
  };
  // A folder and those that hold it.
  const above = (folder: string): string[] =>
    dirname(folder) === folder ? [folder] : [folder, ...above(dirname(folder))];
  return { rootsFor, above };
}

export function createCatalogs<Catalogued extends Catalog>({
  services,
  stores,
  changes,
  view,
  rootsFor,
  above,
  lastKnown,
}: ReturnType<typeof foldersOf> & {
  services: Services;
  stores: Stores;
  changes: NonNullable<Parameters<typeof share>[1]>;
  view: (
    again?: (root: string) => boolean,
    scope?: Scoped,
  ) => Promise<Catalogued>;
  lastKnown: (prs: PR[]) => PR[];
}) {
  const { projects } = stores;
  // What the last catalog of the pages said.
  let lastView: Catalogued | undefined;
  const keptView = async (again?: (root: string) => boolean, scope?: Scoped) =>
    (lastView = await view(again, scope));
  // Git is asked only about the projects at work.
  const workScope: Scoped = (found) => {
    const { projectIds, agentIds } = tasksAtWork(stores, found);
    // An agent can work in a checkout that no linked project has.
    const folders = found.flatMap((a) =>
      agentIds.has(a.id) ? [...rootsOf(projects, a), ...above(a.cwd)] : [],
    );
    return new Set([...rootsFor(projectIds), ...folders]);
  };
  // The folders of one project, and those where its agents work.
  const projectScope =
    (id: string): Scoped =>
    (found) => {
      const sourceId = projects.list().find((p) => p.id === id)?.sourceId;
      const folders = found.flatMap((a) =>
        a.sourceId === sourceId ? above(a.cwd) : [],
      );
      return new Set([...rootsFor([id]), ...folders]);
    };
  // One catalog for the answers about the tasks at work that are built at the same time.
  // A full refresh starts a new one.
  const catalogs = share(() => keptView(undefined, workScope), changes, {
    kept: services.shared,
  });
  // The builds after one change share a catalog too.
  let after: { count: number; catalog: Promise<Catalogued> } | undefined;
  // The agent tools and Git are asked again for the touched projects only.
  function catalogAfter(touch: Touch) {
    if (!lastView || touch.kind === "everything") return catalogs.next();
    // Nothing outside Ducky changed.
    if (touch.kind === "ducky") return Promise.resolve(lastView);
    const count = changes.count();
    if (after?.count !== count) {
      const roots = new Set(
        projects
          .all()
          .filter((p) => touch.ids.includes(p.id))
          .flatMap((p) => rootsOf(projects, p)),
      );
      after = {
        count,
        catalog: keptView((root) => roots.has(root), workScope),
      };
    }
    return after.catalog;
  }
  // A linked project to read only, so an outage does not hide it.
  async function viewProject(id: string, listed?: Promise<Catalogued>) {
    // Anyone can ask for an address that has no project, which reads nothing new.
    const known = projects.list().some((p) => p.id === id);
    const catalog = await (listed ??
      (known ? keptView(undefined, projectScope(id)) : catalogs.recent()));
    const project = findLinked(projects, catalog, id, "read");
    return "status" in project ? project : { catalog, project };
  }
  // The list of one project, for a page that lists pull requests.
  async function projectPullsOf(
    id: string,
    now = false,
  ): Promise<ProjectPulls | undefined> {
    const project = projects.list().find((p) => p.id === id);
    if (!project) return;
    if (!hasCode(project)) return { prs: [] };
    services.pace.opened(project.repository);
    let problem: string | undefined;
    const reason: Why = now
      ? {
          ...{ kind: "refresh", name: "project", projectId: id },
          ...{ since: Date.now(), unanswered: new Set<string>() },
        }
      : { kind: "click", projectId: id };
    const found = await why.run(reason, () =>
      services.readProjectPulls(project.repository, (text) => (problem = text)),
    );
    const readAt = services.pullsReadAt(project.repository);
    return {
      prs: lastKnown(found),
      readAt: readAt === undefined ? undefined : new Date(readAt).toISOString(),
      problem,
    };
  }
  return {
    ...{ keptView, lastView: () => lastView, workScope, projectScope },
    ...{ catalogs, catalogAfter, viewProject, projectPullsOf },
  };
}
