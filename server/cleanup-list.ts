import { folderRepository } from "../services/none/index.ts";
import { codeName, toolOf } from "../services/index.ts";
import { isLaunchBranch } from "../shared/launch.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Publication } from "../shared/schema/publish.ts";
import { orchestratorId } from "../shared/schema/tools.ts";
import { worktreeList, type WorktreeList } from "../shared/schema/worktrees.ts";
import {
  type Facts,
  findRepositories,
  inside,
  isGone,
  readCommits,
  readCommitsHere,
  readFolder,
  readMissing,
  type Repository,
  restoreIt,
  type Row,
} from "./cleanup-git.ts";
import {
  type Checked,
  classify,
  isPublished,
  openPR,
  titleOf,
  unreadable,
} from "./cleanup-groups.ts";
import { expandHome } from "./config.ts";
import { type Context } from "./context.ts";
import { decisionOn, undecided } from "./decisions.ts";
import { toolNames } from "./messages.ts";
import { defaultBranch, real, type Catalog } from "./orchestrators/index.ts";
import { readOwners, type Linked, type Owners } from "./owners.ts";
import { Refusal } from "./refusal.ts";
import { readSpec } from "./specs.ts";
import { inBatches } from "./sources/cache.ts";
import { explain, isRefused } from "./sources/problems.ts";
import { busy } from "./worktrees.ts";

// What a cleanup needs from the context.
export type Ducky = Pick<
  Context,
  | "branches"
  | "designs"
  | "directory"
  | "kept"
  | "linkedAgents"
  | "plans"
  | "progress"
  | "projects"
  | "roadmaps"
  | "services"
  | "workflows"
>;

// `silent` has the projects for which an agent tool or the code service did not answer,
// so the list can lack what an earlier one had.
export interface Listing {
  list: WorktreeList;
  silent: string[];
  // What this list lacks. An earlier one that stays in its place does not.
  partial?: WorktreeList["errors"];
}

interface Check {
  ducky: Ducky;
  catalog: Catalog;
  agents: Linked;
  // Before a removal.
  fresh: boolean;
  assignments: Assignment[];
  publications: Publication[];
  linked: Set<string>;
  designAt: DesignAt;
  // Every worktree and workspace that exists, to find one inside another.
  folders: string[];
  // Projects whose worktrees Git could not list. One can be inside another.
  unlisted: string[];
}

const designWaits =
  "Its design has no approval yet. Approve it or stop it first.";

type DesignAt = (row: Pick<Row, "id" | "branch">) => string | undefined;

// Why the design of a worktree still needs the owner.
export async function openPlaces(
  stores: Pick<Ducky, "designs" | "projects">,
): Promise<DesignAt> {
  const { designs, projects } = stores;
  const waiting = undecided(stores);
  const places = new Map<string | undefined, string>();
  await Promise.all(
    designs.all().map(async (design) => {
      const end = decisionOn(design, projects);
      const place = projects.assignment(design.id)?.workspaceId;
      if (end?.kind !== "approved" || !place) return;
      const now = await readSpec(place, design.path);
      if ("version" in now && now.version !== end.version)
        places.set(
          place,
          `${design.path} changed after you approved it. Approve the new version, or delete this file, first.`,
        );
    }),
  );
  for (const { id } of waiting)
    places.set(projects.assignment(id)?.workspaceId, designWaits);
  // The start of a designer that was not confirmed has only its branch.
  return ({ id, branch }) =>
    places.get(id) ??
    (waiting.some(({ build }) => isLaunchBranch(build.requestId, branch))
      ? designWaits
      : undefined);
}

// The agents that work in a worktree, or in a folder inside it.
export async function findAgents({ agents }: Catalog) {
  const placed = await Promise.all(
    agents.map(async (agent) => ({
      agent,
      cwd: await real(expandHome(agent.cwd)),
    })),
  );
  return (id: string) =>
    placed
      .filter(({ agent, cwd }) => agent.workspace.id === id || inside(cwd, id))
      .map(({ agent }) => agent);
}

const unreadPulls = (repository?: string) =>
  `Ducky could not read some pull requests on ${codeName(repository)}, so a worktree can lack its own. Refresh the page later to check again.`;

async function checkRepository(
  context: Check,
  { source, sourceIds, root, rows }: Repository,
): Promise<{
  rows: Omit<Checked, "kept">[];
  silent: string[];
  partial: WorktreeList["errors"];
}> {
  const { ducky, catalog, assignments, linked, folders, unlisted } = context;
  const { services } = ducky;
  const { git } = services;
  const { alone } = source;
  const repository =
    source.project.repository ??
    (alone ? folderRepository(source.project.id) : undefined);
  const down = [...catalog.errors];
  const managers = new Map<string, NonNullable<Facts["manager"]>>();
  const owned = await Promise.all(
    services.orchestrators
      .filter((tool) => !down.includes(tool.id))
      .map(async ({ id, worktrees }) => {
        const paths = await worktrees(root).catch(() => {
          down.push(id);
          return [];
        });
        return { id, paths };
      }),
  );
  // A tool can list only its own worktrees, and has to forget them too.
  for (const tool of orchestratorId.options)
    for (const path of owned.find((o) => o.id === tool)?.paths ?? []) {
      const id = await real(path);
      if (!managers.has(id)) managers.set(id, { id: tool, path });
    }
  const shared = down.length
    ? `Ducky could not check ${toolNames(down)}. Check that ${down.length > 1 ? "they run" : "it runs"}, then refresh the page.`
    : unlisted.length
      ? `Git could not list the worktrees of ${unlisted.join(", ")}, and one can be inside it. Run git worktree list in ${unlisted.length > 1 ? "each project" : "that project"} to see why.`
      : repository
        ? undefined
        : `Its project has no ${codeName()} origin, so Ducky cannot check its commits. Set origin to its ${codeName()} address, then refresh the page.`;
  const agentsOf = await findAgents(catalog);
  const base = await defaultBranch(git, root).catch(() => null);
  // The Git folder that every worktree shares.
  const common = git.sharedFolderOf(root);
  // The branch that each local one follows on the code service.
  const upstreams = git.upstreams(root);
  // Each worktree that needs one of them reports its failure.
  for (const shared of [common, upstreams]) shared.catch(() => {});
  const all: Facts[] = [];
  await inBatches(rows, async (row) => {
    const { id } = row;
    const facts: Facts = {
      ...row,
      missing: false,
      problem: row.locked
        ? "It is locked in Git. Run git worktree unlock first."
        : shared,
      keep: row.main
        ? "It is the main checkout."
        : linked.has(id) || catalog.sources.some((s) => s.project.id === id)
          ? "A project in Ducky or in an agent tool uses it."
          : folders.some((path) => path !== id && inside(path, id))
            ? "Another worktree is inside it."
            : undefined,
      running: busy(catalog, id, assignments, context.publications),
      design: context.designAt(row),
      agents: agentsOf(id),
      submodules: false,
      hidden: 0,
      pushes: [],
      names: [],
      manager: managers.get(id),
    };
    all.push(facts);
    const disk = id.match(/^\/Volumes\/[^/]+/)?.[0];
    try {
      const gone = await isGone(id);
      if (gone && disk && (await isGone(disk)))
        facts.problem =
          "Its disk is not connected. Connect it, then refresh the page.";
      else facts.missing = gone;
      if (/^0+$/.test(row.head))
        facts.problem ??=
          "It has no commit yet." +
          (facts.missing
            ? restoreIt
            : " Make the first one there, then refresh the page.");
      else if (facts.missing) await readMissing(git, root, common, facts);
      else if (!gone) await readFolder(git, root, common, facts);
    } catch {
      facts.problem ??= unreadable(facts);
    }
    if (!/^0+$/.test(row.head)) {
      facts.committedAt = await git
        .committedAt(root, row.head)
        .then((seconds) => seconds * 1000)
        .catch(() => undefined);
      facts.commits = await (
        alone
          ? readCommitsHere(git, root, facts)
          : readCommits(git, root, base, upstreams, facts)
      ).catch(() => {
        facts.problem ??= unreadable(facts);
        return undefined;
      });
    }
    const updates = facts.agents
      .map((a) => Date.parse(a.updatedAt))
      .filter(Number.isFinite);
    if (updates.length)
      facts.activeAt = Math.max(facts.activeAt ?? 0, ...updates);
    if (
      facts.submodules &&
      !facts.missing &&
      !(facts.manager && toolOf(facts.manager.id).removesSubmodules)
    )
      facts.keep ??= "It has submodules, so Git does not remove it.";
  });
  const heads = all.filter((f) => f.commits).map((f) => f.head);
  const branches = all.flatMap((f) => f.names);
  let failure: unknown;
  const there = !repository
    ? undefined
    : await services
        .readPublished(repository, {
          heads: [...new Set(heads)],
          branches: [...new Set(branches)],
          pushes: all.flatMap((f) => f.pushes),
        })
        .catch((error: unknown) => {
          failure = error;
        });
  // The others stay, whatever their tasks say.
  const decides = (f: Facts) => !f.missing && !f.running && !f.keep;
  const owners = repository
    ? await readOwners(
        ducky,
        context.agents,
        // The list shows what each one is for. Many tasks go through the main checkout,
        // so none of them names it.
        all
          .filter((f) => decides(f) || (!context.fresh && !f.main))
          .map((f) => ({
            ...{ id: f.id, repository, branch: f.branch },
            names: f.names.filter((name) => "origin/" + name !== base),
            agents: f.agents.map((a) => a.id),
            committedAt: f.committedAt,
          })),
        context.fresh,
      )
    : new Map<string, Owners>();
  const now = Date.now();
  const checked = all.map((facts) => {
    facts.owners = owners.get(facts.id);
    if (decides(facts)) facts.standing = facts.owners?.standing;
    if (!there) {
      // A missing folder with a branch loses nothing, whatever the code service has.
      if (!facts.missing)
        facts.problem ??=
          explain(codeName(repository), failure, { what: repository }) +
          " Refresh the page later to check again.";
      // The last fetch is no proof of what the code service has now.
      if (facts.commits) facts.commits = undefined;
    } else {
      if (isPublished(facts, there)) facts.commits = 0;
      facts.pr = openPR(facts, there);
    }
    if (facts.commits !== undefined) facts.commits += facts.hidden;
    const { activeAt, manager, missing } = facts;
    return {
      ...classify(facts, now),
      id: facts.id,
      title: titleOf(facts),
      path: facts.path,
      root,
      missing,
      alone: alone || undefined,
      project: source.project.name,
      sourceIds,
      main: facts.main,
      branch: facts.branch || undefined,
      head: facts.head,
      activeAt:
        activeAt === undefined ? undefined : new Date(activeAt).toISOString(),
      files: facts.files,
      commits: facts.commits,
      agents: facts.agents,
      pr: facts.pr,
      taskIds: facts.owners && [
        ...new Set([...facts.owners.tasks, ...facts.owners.named]),
      ],
      pulls: facts.owners?.allPulls,
      owners: facts.owners,
      // Git forgets an entry without a folder, whoever made it.
      manager: missing ? undefined : manager?.id,
      tool: missing ? undefined : manager,
    };
  });
  const isPartial = [...owners.values()].some((o) => o.silent);
  const isSilent =
    down.length > 0 ||
    (failure !== undefined && !isRefused(codeName(repository), failure)) ||
    isPartial;
  return {
    rows: checked,
    silent: isSilent ? sourceIds : [],
    // A worktree in use does not say it itself.
    partial: isPartial
      ? [
          {
            project: source.project.name,
            sourceIds,
            reason: unreadPulls(repository),
          },
        ]
      : [],
  };
}

// Checks every worktree, or only those of a project, or only the one with this id.
export async function check(
  ducky: Ducky,
  catalog: Catalog,
  { id, sourceId }: { id?: string; sourceId?: string } = {},
) {
  const { kept, projects } = ducky;
  // Read before Git answers, so that a slow answer never drops a newer mark.
  const marks = kept.list();
  const { repositories, errors, folders, unlisted } = await findRepositories(
    ducky.services.git,
    catalog,
    projects,
  );
  if (!id)
    for (const { rows } of repositories)
      for (const mark of marks)
        if (mark.root === rows[0].id && !rows.some((r) => r.id === mark.id))
          kept.forget(mark.id);
  const context = {
    ducky,
    catalog,
    agents: await ducky.linkedAgents(catalog),
    fresh: !!id,
    assignments: projects.allAssignments(),
    publications: projects.publications(),
    linked: new Set(projects.all().map((p) => p.workspaceId)),
    designAt: await openPlaces(ducky),
    folders,
    unlisted,
  };
  const found = await Promise.all(
    repositories
      .filter((r) => !sourceId || r.sourceIds.includes(sourceId))
      .map((r) => ({
        ...r,
        rows: id ? r.rows.filter((row) => row.id === id) : r.rows,
      }))
      .filter((r) => r.rows.length)
      .map((r) => checkRepository(context, r)),
  );
  const names = ducky.branches.list();
  return {
    // Read last, because the owner can choose while the code service answers.
    worktrees: found
      .flatMap((r) => r.rows)
      .map((w) => ({
        ...w,
        kept: kept.has(w.id),
        remote: names.find(
          (n) => n.local === w.branch && w.sourceIds.includes(n.sourceId),
        )?.remote,
      })),
    errors,
    partial: found.flatMap((r) => r.partial),
    // A tool that is down can hide any project.
    silent: catalog.errors.length
      ? [...projects.enabled()]
      : found.flatMap((r) => r.silent),
  };
}

// A reviewer can know only the pull request. Its task is the one of the worktree where
// the pull request was made.
function shareTasks(rows: Checked[]) {
  const tasks = new Map<string, string[]>();
  for (const { owners } of rows)
    for (const pull of owners?.pulls ?? [])
      tasks.set(pull, [...(tasks.get(pull) ?? []), ...owners!.tasks]);
  return rows.map((row) =>
    row.taskIds?.length
      ? row
      : {
          ...row,
          taskIds: [
            ...new Set(
              row.owners?.pulls.flatMap((pull) => tasks.get(pull) ?? []),
            ),
          ],
        },
  );
}

// Of every project, or only of this one.
export async function listWorktrees(
  ducky: Ducky,
  sourceId?: string,
): Promise<Listing> {
  const { worktrees, errors, partial, silent } = await check(
    ducky,
    await ducky.directory(),
    { sourceId },
  );
  // The page keeps its last list after a failure, and an empty one would replace it.
  if (sourceId && !worktrees.length)
    throw new Refusal(
      502,
      errors.find((e) => e.sourceId === sourceId)?.reason ??
        "Git lists no worktree in this project. Check its folder.",
    );
  return {
    list: worktreeList.parse({
      worktrees: shareTasks(worktrees),
      // The other projects have their own page.
      errors: sourceId ? [] : errors,
    }),
    ...{ partial, silent },
  };
}
