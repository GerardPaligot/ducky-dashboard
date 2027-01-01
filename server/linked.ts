import { codeName, toolOf } from "../services/index.ts";
import { basename } from "node:path";
import { type Assignment } from "../shared/schema/launch.ts";
import {
  type DuckyProject,
  type LinkedProject,
  type Outage,
  type SourceProject,
  type UnavailableProject,
} from "../shared/schema/projects.ts";
import {
  orchestratorId,
  orchestratorNames,
  type OrchestratorId,
} from "../shared/schema/tools.ts";
import { concerns, hasAgents } from "../shared/services.ts";
import { hasCode, shortName } from "../shared/tasks.ts";
import {
  whyUnavailable,
  type Address,
  type Reason,
} from "../shared/unavailable.ts";
import { computerOf, type ComputerId } from "../shared/places.ts";
import { checkoutAt, homeOf, noFolder, runsOn, type Where } from "./located.ts";
import { silence, unreadOrigin } from "./messages.ts";
import { repositoryIn, type Catalog } from "./orchestrators/index.ts";
import { type Projects } from "./services.ts";
import { type FailureLog } from "./sources/problems.ts";

// How long an answer that does not fit a link can be wrong. Until then, Ducky checks
// again and tells nobody that the project is gone.
const patience = 5 * 60_000;

// The catalog as this project needs it. A tool that it does not use cannot hold it back.
export function seenBy<
  C extends Pick<Catalog, "errors" | "older"> & Partial<Pick<Catalog, "away">>,
>(project: Pick<DuckyProject, "services">, catalog: C): C {
  const own = (tool: OrchestratorId) => concerns(project, tool);
  // The same object if it can, because some callers keep what they read for it.
  return catalog.errors.every(own) &&
    catalog.older.every(own) &&
    !catalog.away?.some((c) => !own(c.tool))
    ? catalog
    : {
        ...catalog,
        ...(catalog.away && {
          away: catalog.away.filter((c) => own(c.tool)),
        }),
        errors: catalog.errors.filter(own),
        older: catalog.older.filter(own),
      };
}

// The same for a folder, which several projects can have.
export function seenAt(projects: Projects, catalog: Catalog, root = "") {
  const sourceId = homeOf(projects, root);
  const own = projects.list().filter((p) => p.sourceId === sourceId);
  const concerned = (tool: OrchestratorId) =>
    !own.length || own.some((p) => concerns(p, tool));
  return { ...catalog, errors: catalog.errors.filter(concerned) };
}

// What says that this computer does not answer, for one of its tools or for any of them. One
// that is silent counts before one that is only slow, and that one before a slow one whose last
// list is there.
export function awayFrom(
  { away }: Pick<Catalog, "away">,
  computer: ComputerId | undefined,
  tool?: OrchestratorId,
) {
  if (!computer) return;
  const rows = away.filter(
    (c) => c.computer === computer && (!tool || c.tool === tool),
  );
  return rows.find((c) => !c.slow) ?? rows.find((c) => !c.at) ?? rows[0];
}

// The agents of this tool that worked there before its computer stopped answering.
export const awayAgents = (
  away: Catalog["away"],
  tool: OrchestratorId,
  before: Catalog["agents"] = [],
) => before.filter((a) => awayFrom({ away }, computerOf(a.id), tool));

const answered = (handles: object) => Object.keys(handles).length > 0;

// What did not answer about a checkout, or about one of its workspaces.
export function outageOf(
  catalog: Catalog,
  sourceId: string,
  // Whether a tool listed it just now.
  listed: boolean,
  // Without a code service, the origin does not matter.
  linksCode = true,
): Outage | undefined {
  const { errors, known, memory, sources } = catalog;
  const knows = errors.filter((id) => {
    const roots = known.get(id)?.roots;
    return !roots || roots.has(sourceId);
  });
  const tools = listed || knows.length ? knows : errors;
  const unread =
    linksCode && !!sources.find((s) => s.project.id === sourceId)?.unread;
  if (!tools.length && !unread) return;
  const times = [
    ...tools.map((id) => known.get(id)?.at),
    ...(unread ? [memory.origins.get(sourceId)?.at] : []),
  ];
  return {
    reason: [
      ...(tools.length ? [silence(tools, catalog)] : []),
      ...(unread ? [unreadOrigin] : []),
    ].join(" "),
    readAt: times.every((at) => at !== undefined)
      ? new Date(Math.min(...times)).toISOString()
      : undefined,
    blocked: !listed || unread,
  };
}

// The project with its folder on one computer.
export type Located = LinkedProject & { root: string; workspace: string };

// What everything that answered says about a link: the project, or why it is not there.
function locate(
  projects: Projects,
  project: DuckyProject,
  everything: Catalog,
  enabled: Set<string>,
  where: Where = runsOn(projects, project),
): Located | { reason: Reason; address?: Address } {
  const catalog = seenBy(project, everything);
  const { sourceId, repository } = project;
  if (!enabled.has(sourceId)) return { reason: "removed" };
  const at = checkoutAt(projects, project, where);
  if (!at) return { reason: "workspace" };
  const { root, workspace: workspaceId } = at;
  const away = awayFrom(catalog, where.computer);
  const isBlocked = away && {
    ...{ ...project, ...at },
    outage: { reason: away.reason, readAt: away.at, blocked: true },
  };
  // The last list of a slow computer is enough to go on.
  if (isBlocked && !(away.slow && away.at)) return isBlocked;
  const source = catalog.sources.find((s) => s.project.id === root);
  // Without a code service, the origin of the folder can be anything.
  const linksCode = hasCode(project);
  if (
    linksCode &&
    source &&
    !catalog.outOfScope?.has(root) &&
    !source.unread &&
    repositoryIn(source.origin) !== repository
  )
    return { reason: "repository", address: source.origin?.address };
  const found = catalog.workspaces.get(workspaceId);
  const workspace = found?.root === root ? found : undefined;
  // Nothing has to list the folder of a project without an agent tool.
  const listed =
    !hasAgents(project) || (!!workspace && answered(workspace.handles));
  // The folder can be newer than that list.
  if (!listed && isBlocked) return isBlocked;
  // A tool that did not answer may know the workspace, also when it failed only once
  // and the page does not say it yet.
  if (!listed && !catalog.errors.length && !catalog.older.length)
    return {
      reason: catalog.ambiguous.has(workspaceId) ? "name" : "workspace",
    };
  return {
    ...{ ...project, ...at },
    workspaceName: workspace?.name ?? project.workspaceName,
    outage: outageOf(catalog, root, listed, linksCode),
  };
}

// The projects to show, and why the others are not there. The first answer that does
// not fit a link can be wrong, so the project stays for some minutes and starts nothing.
export function linkedProjects(projects: Projects, catalog: Catalog) {
  const enabled = projects.enabled();
  const shown: LinkedProject[] = [];
  const unavailable: UnavailableProject[] = [];
  for (const project of projects.all()) {
    const found = locate(projects, project, catalog, enabled);
    if (!("reason" in found)) {
      const { root: _, workspace: __, ...linked } = found;
      shown.push(linked);
      continue;
    }
    const { reason, address } = found;
    const { fact, help } = whyUnavailable(reason, project.repository, address);
    const since = projects.problemSince(project.id) ?? Date.now();
    if (reason !== "removed" && Date.now() - since < patience)
      shown.push({
        ...project,
        outage: {
          reason: fact,
          blocked: true,
          since: new Date(since).toISOString(),
        },
      });
    else
      unavailable.push({
        id: project.id,
        name: project.name,
        repository: project.repository,
        sourceId: project.sourceId,
        reason,
        detail: `${fact} ${help}`,
      });
  }
  return { shown, unavailable };
}

export type Access =
  | { kind: "ready"; project: Located }
  // A tool, Git or the computer of the work did not answer. `away` only for that computer.
  | {
      kind: "silent";
      project: Located;
      reason: string;
      away?: ComputerId;
    }
  // The answer does not fit the link. It can be wrong for a moment.
  | { kind: "checking"; project: Located; reason: string }
  // It still does not fit after some minutes. The owner has to look.
  | { kind: "missing"; reason: string }
  // The owner removed the project or its link.
  | { kind: "gone"; reason: string };

// Why a tool that answered shows nothing of a project that another tool still knows.
export function hiddenBy(
  tool: OrchestratorId,
  { root }: { root: string },
  { ambiguous, sources }: Catalog,
) {
  const nameIn = (source?: Catalog["sources"][number]) =>
    source?.handles[tool]?.name;
  const name = nameIn(sources.find((s) => s.project.id === root));
  if (!name)
    return {
      fact: `${orchestratorNames[tool]} does not list this project.`,
      help: "Add its folder there again.",
    };
  if (
    toolOf(tool).uniqueNames &&
    ambiguous.size &&
    sources.filter((source) => nameIn(source) === name).length > 1
  )
    return whyUnavailable("name");
}

const isSameWhere = (a: Where, b: Where) => a.computer === b.computer;

// The project on another computer than the one where it runs now, because older work can
// still be there. Undefined when the usual answer is about the right one.
function elsewhere(
  projects: Projects,
  catalog: Catalog,
  id: string,
  where: Where | undefined,
) {
  const known = where && projects.all().find((p) => p.id === id);
  if (!known || isSameWhere(where, runsOn(projects, known))) return;
  const found = locate(projects, known, catalog, projects.enabled(), where);
  if (!("reason" in found)) return { project: found };
  if (found.reason === "removed") return;
  const at = checkoutAt(projects, known, where);
  if (!at) return { reason: noFolder };
  const { fact, help } = whyUnavailable(
    found.reason,
    known.repository,
    found.address,
  );
  const since = projects.problemSince(id, hereOr(where)) ?? Date.now();
  return Date.now() - since < patience
    ? {
        project: {
          ...{ ...known, ...at },
          outage: {
            reason: fact,
            blocked: true,
            since: new Date(since).toISOString(),
          },
        },
      }
    : { reason: `This project is unavailable there. ${fact} ${help}` };
}

// Where a problem on a computer is kept, beside those of the tools.
const hereOr = ({ computer = "mac" }: Where) => computer;

// With a tool, also whether that one shows the project, for a step that needs it. Without
// `where`, the answer is about the computer where the project runs.
export function accessTo(
  projects: Projects,
  catalog: Catalog,
  id: string,
  tool?: OrchestratorId,
  where?: Where,
): Access {
  const other = elsewhere(projects, catalog, id, where);
  if (other?.reason) return { kind: "missing", reason: other.reason };
  const { shown, unavailable } = linkedProjects(projects, catalog);
  const usual = shown.find((p) => p.id === id);
  const project: Located | undefined =
    other?.project ?? (usual && { ...usual, ...checkoutAt(projects, usual)! });
  if (project) {
    const { outage } = project;
    if (outage?.blocked) {
      const { reason } = outage;
      if (outage.since) return { kind: "checking", project, reason };
      const { computer } = where ?? runsOn(projects, project);
      const away = awayFrom(seenBy(project, catalog), computer);
      return {
        ...{ kind: "silent", project, reason },
        ...(away && !away.slow && { away: away.computer }),
      };
    }
    const hidden =
      tool &&
      !catalog.errors.includes(tool) &&
      !catalog.absent.includes(tool) &&
      hiddenBy(tool, project, catalog);
    if (!hidden) return { kind: "ready", project };
    const since = projects.problemSince(id, tool) ?? Date.now();
    return Date.now() - since < patience
      ? { kind: "checking", project, reason: hidden.fact }
      : { kind: "missing", reason: `${hidden.fact} ${hidden.help}` };
  }
  const known = unavailable.find((p) => p.id === id);
  return {
    kind: known && known.reason !== "removed" ? "missing" : "gone",
    reason: known
      ? "This project is unavailable. " + known.detail
      : "This project is not linked any more.",
  };
}

export type Hidden = {
  kind: "silent" | "checking" | "missing";
  reason: string;
};

// Why the agent of a launch may only seem to be gone.
export function hiddenIn(
  projects: Projects,
  catalog: Catalog,
  {
    computer,
    projectId,
    orchestrator,
  }: Pick<Assignment, "computer" | "orchestrator" | "projectId">,
): Hidden | undefined {
  const access = accessTo(projects, catalog, projectId, orchestrator, {
    computer,
  });
  return access.kind === "ready" || access.kind === "gone"
    ? undefined
    : { kind: access.kind, reason: access.reason };
}

// A linked project, or what to answer without it. An action also needs that nothing
// it depends on is silent or in doubt.
export function findLinked(
  projects: Projects,
  catalog: Catalog,
  id: string,
  use: "act" | "read" = "act",
  where?: Where,
) {
  const access = accessTo(projects, catalog, id, undefined, where);
  if ("project" in access && (use === "read" || access.kind === "ready"))
    return access.project;
  const { kind, reason } = access as Exclude<Access, { kind: "ready" }>;
  return kind === "silent" || kind === "checking"
    ? { status: 502, body: { error: reason + " Try again." } }
    : { status: 404, body: { error: reason } };
}

// Why nothing can be sent from a checkout whose origin is not the linked one.
export function originProblem(
  projects: Projects,
  catalog: Catalog,
  root: string,
) {
  const enabled = projects.enabled();
  const sourceId = homeOf(projects, root);
  const links = projects.list().filter((p) => p.sourceId === sourceId);
  const found = links.map((project) =>
    locate(projects, project, catalog, enabled, { computer: computerOf(root) }),
  );
  const [first] = found;
  return first &&
    found.every((f) => "reason" in f && f.reason === "repository") &&
    "reason" in first
    ? whyUnavailable("repository", links[0].repository, first.address).fact
    : undefined;
}

const answers: Record<Exclude<Reason, "removed">, string> = {
  workspace: "workspace not found",
  name: "two projects have the same name",
  repository: "not the linked address",
};

const addresses: Record<Address["kind"], string> = {
  known: `an address on ${codeName()}`,
  other: "another address",
  none: "no address",
};

// What Git answered, without the address: it can hold a password or a token.
function gitSaid({ sources }: Catalog, sourceId: string) {
  const source = sources.find((s) => s.project.id === sourceId);
  if (!source) return "folder not listed";
  if (source.origin)
    return `Git exit code ${source.origin.code}, ${addresses[source.origin.address.kind]}`;
  return source.unread
    ? "Git did not answer"
    : "Git not asked, the tool does not list a Git folder";
}

// The same for the other folders of a project, where older work can still be.
function trackElsewhere(
  projects: Projects,
  project: DuckyProject,
  catalog: Catalog,
  enabled: Set<string>,
) {
  const checkouts = projects.checkoutsOf(project.sourceId);
  if (!checkouts.length) return;
  const usual = runsOn(projects, project);
  for (const where of [{}, ...checkouts] as Where[]) {
    const key = hereOr(where);
    if (isSameWhere(where, usual)) {
      projects.endProblem(project.id, key);
      continue;
    }
    const { computer } = where;
    // An old list is not what is true now.
    if (awayFrom(catalog, computer)) continue;
    const found = locate(projects, project, catalog, enabled, { computer });
    if ("reason" in found) projects.startProblem(project.id, Date.now(), key);
    else if (!found.outage?.blocked) projects.endProblem(project.id, key);
  }
}

// Remembers since when an answer does not fit a link, also after a restart. Only an
// answer that is certain starts or ends such a problem.
export function trackProblems(
  projects: Projects,
  catalog: Catalog,
  // The tools that the workflows use, asked once for all projects.
  toolsOf: () => (projectId: string) => ReadonlySet<OrchestratorId>,
  failures?: Pick<FailureLog, "note">,
) {
  const enabled = projects.enabled();
  const usedIn = toolsOf();
  const worksAgain = (since: number) =>
    `Project · works again after ${Math.round((Date.now() - since) / 1000)} s`;
  for (const project of projects.all()) {
    const { id } = project;
    const { root, workspace } = checkoutAt(projects, project) ?? {
      ...{ root: project.sourceId, workspace: project.workspaceId },
    };
    // A folder that Git was not asked about stays as it was.
    if (catalog.outOfScope?.has(root)) continue;
    trackElsewhere(projects, project, catalog, enabled);
    const { computer } = runsOn(projects, project);
    // An old list is not what is true now.
    const isOld = !!awayFrom(catalog, computer);
    const found = locate(projects, project, catalog, enabled);
    if ("reason" in found) {
      if (found.reason === "removed") {
        projects.endProblem(id);
        for (const tool of orchestratorId.options)
          projects.endProblem(id, tool);
      } else if (!isOld && projects.startProblem(id, Date.now()))
        failures?.note(
          `Project · ${answers[found.reason]} · ${gitSaid(catalog, root)}`,
        );
      continue;
    }
    const used = usedIn(id);
    for (const tool of orchestratorId.options) {
      if ([catalog.errors, catalog.older, catalog.absent].flat().includes(tool))
        continue;
      if (awayFrom(catalog, computer, tool)) continue;
      const since = projects.problemSince(id, tool);
      if (used.has(tool) && hiddenBy(tool, { root }, catalog)) {
        if (projects.startProblem(id, Date.now(), tool))
          failures?.note(
            `Project · not shown by ${orchestratorNames[tool]} · ${gitSaid(catalog, root)}`,
          );
      } else if (since !== undefined) {
        projects.endProblem(id, tool);
        failures?.note(
          `${worksAgain(since)} · ${orchestratorNames[tool]} · ${gitSaid(catalog, root)}`,
        );
      }
    }
    const since = projects.problemSince(id);
    const { handles = {} } = catalog.workspaces.get(workspace) ?? {};
    // An older answer of a tool is not what is true now.
    const fresh = orchestratorId.options.some(
      (tool) => handles[tool] && !catalog.older.includes(tool),
    );
    if (since === undefined || found.outage?.blocked || !fresh || isOld)
      continue;
    projects.endProblem(id);
    failures?.note(`${worksAgain(since)} · ${gitSaid(catalog, root)}`);
  }
}

// The same catalog for a page. While Ducky checks again, a checkout keeps the address
// that was linked, so that its agents and pull requests stay together.
export function withLinkedOrigins(
  projects: Projects,
  catalog: Catalog,
): Catalog {
  const checking = linkedProjects(projects, catalog).shown.filter(
    (p) => p.outage?.since,
  );
  return {
    ...catalog,
    sources: catalog.sources.map((source) => {
      const { project } = source;
      const repository = checking.find(
        (p) => checkoutAt(projects, p)?.root === project.id,
      )?.repository;
      return repository && originProblem(projects, catalog, project.id)
        ? { ...source, project: { ...project, repository } }
        : source;
    }),
  };
}

// The projects in Ducky, with what did not answer about them. A tool may not list one of
// them now, or not have it any more.
export function linkableSources(
  projects: Projects,
  catalog: Catalog,
): SourceProject[] {
  const { sources } = catalog;
  return [...projects.enabled()].map((id) => {
    const root = checkoutAt(projects, { sourceId: id })?.root ?? id;
    const source = sources.find((s) => s.project.id === root);
    const own = projects.all().filter((p) => p.sourceId === id);
    const linked = own.find(hasCode)?.repository;
    const linksCode = !own.length || own.some(hasCode);
    const project = source?.project ?? {
      id,
      name: linked ? shortName(linked) : basename(id),
      orchestrators: [],
      repository: linked,
      workspaceCount: 0,
      workspaces: [],
    };
    return {
      ...{ ...project, id },
      outage: outageOf(
        catalog,
        root,
        (!!own.length && !own.some(hasAgents)) ||
          (!!source && answered(source.handles)),
        linksCode,
      ),
    };
  });
}
