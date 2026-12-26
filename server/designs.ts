import { isDeepStrictEqual } from "node:util";
import { sameBot } from "../shared/bots.ts";
import {
  countWords,
  designs as isDesigner,
  isOpen,
} from "../shared/designs.ts";
import { launchBranch, worktreeReasons } from "../shared/launch.ts";
import { agentOf, endOf } from "../shared/launches.ts";
import {
  type Design,
  type DesignDetail,
  type DesignRequest,
  type DesignState,
  type ShownDesign,
} from "../shared/schema/designs.ts";
import {
  type ApprovedLaunch,
  type Assignment,
} from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { canFollow } from "../shared/workflows.ts";
import { type Agents } from "./agents.ts";
import { isGone } from "./cleanup.ts";
import { decisionOn } from "./decisions.ts";
import { launch, noDefaultBranch, stepIds, type Planning } from "./launch.ts";
import { findLinked, hiddenIn } from "./linked.ts";
import { uncheckedTools, unknownProject, unsureTools } from "./messages.ts";
import { defaultBranch, type Catalog } from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import {
  changedFiles,
  hiddenFiles,
  hideSpec,
  nameSpec,
  narrowRules,
  readSpec,
  type Spec,
} from "./specs.ts";
import { type Stores } from "./storage/index.ts";
import { alone, findDesigned, hasCommits } from "./worktrees.ts";

type Start = Extract<DesignRequest, { type: "start" }>;

type Decision = Extract<DesignRequest, { type: "approve" | "skip" }>;

// What is true about a design now.
type Seen = {
  state: DesignState;
  // Its worktree. Absent once it is gone.
  place?: string;
  // Absent when there is no file that Ducky can show.
  now?: Spec;
};

const listed = (names: string[]) =>
  names.length > 1
    ? names.slice(0, -1).join(", ") + " and " + names.at(-1)
    : names[0];

const namesShown = 5;

const shortList = (files: string[]) => {
  const more = files.length - namesShown;
  return listed([
    ...files.slice(0, namesShown),
    ...(more > 0 ? [`${more} more`] : []),
  ]);
};

// No design holds the direction of the owner then, so the builder gets it.
const withoutDesign = (
  build: ApprovedLaunch,
  instructions = "",
): ApprovedLaunch => ({
  ...build,
  design: { kind: "without" },
  instructions,
});

// Starts a task with a design, and its builder once the owner approved it. Nothing here
// runs on a timer, so nothing is approved without a click.
export function createDesigns(
  services: Services,
  { bots, designs, projects, workflows }: Stores,
  linkedAgents: Agents["linkedAgents"],
  directory: () => Promise<Catalog>,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
) {
  const start = (value: unknown, catalog: Catalog, how: Planning) =>
    launch(
      services,
      projects,
      bots,
      workflows,
      catalog,
      directory,
      projectSnapshot,
      value,
      how,
    );

  const failed = ({ agentId }: Assignment, { agents }: Catalog) =>
    agents.find((a) => a.id === agentId)?.status === "failed" || undefined;

  // What the designer does. Undefined once it ended.
  function workOf(launch: Assignment, catalog: Catalog) {
    const tool = orchestratorNames[launch.orchestrator];
    const errors = unsureTools(catalog);
    const working = (note?: string, unread?: true) => ({
      ...{ kind: "working" as const, note, unread },
    });
    if (errors[launch.orchestrator])
      return working(`Ducky cannot check ${tool}.`, true);
    const hidden = hiddenIn(projects, catalog, launch);
    if (hidden) return working(hidden.reason, true);
    const assignments = projects.allAssignments();
    const work = { agents: catalog.agents, assignments, errors };
    // A message that Ducky sent to the designer is its work too.
    const last = assignments
      .filter(
        (a) =>
          launch.agentId &&
          a.existingAgentId === launch.agentId &&
          a.status !== "failed",
      )
      .reduce(
        (a, b) => (Date.parse(b.createdAt) > Date.parse(a.createdAt) ? b : a),
        launch,
      );
    if (endOf(last, work) !== undefined) return;
    return working(
      agentOf(launch, work)?.status === "waiting"
        ? `The designer has a question. Answer it in ${tool}.`
        : undefined,
    );
  }

  async function look(
    design: Design,
    launch: Assignment,
    catalog: Catalog,
    sourceId: string,
  ): Promise<Seen> {
    const branch = launchBranch(design.build.requestId);
    const known =
      launch.workspaceId ??
      // The start was not confirmed, so only its branch says where it is.
      [...((await catalog.worktrees(sourceId)) ?? [])].find(
        ([, tree]) => tree.branch === branch,
      )?.[0];
    const gone = !known || (await isGone(known).catch(() => false));
    const place = gone ? undefined : known;
    const found = place ? await readSpec(place, design.path) : undefined;
    const now = found && "text" in found ? found : undefined;
    const end = decisionOn(design, projects);
    if (end)
      return {
        ...{ place, now },
        state:
          end.kind === "approved"
            ? {
                ...{ kind: end.kind, at: end.at },
                ...(now && now.version !== end.version && { changed: true }),
                ...(found &&
                  "reason" in found && {
                    note: `The file is not the approved one any more. ${found.reason}`,
                  }),
              }
            : end,
      };
    const working = workOf(launch, catalog);
    if (working) return { state: working, place, now };
    if (now)
      return {
        ...{ place, now },
        state: {
          kind: "review",
          version: now.version,
          words: countWords(now.text),
          failed: failed(launch, catalog),
        },
      };
    return {
      place,
      state: {
        kind: "missing",
        failed: failed(launch, catalog),
        reason:
          found && "reason" in found
            ? found.reason
            : launch.status === "started"
              ? "The worktree of this design is gone, and its file with it."
              : `The start of the designer was not confirmed. Check ${orchestratorNames[launch.orchestrator]}.`,
      },
    };
  }

  const show = (
    { build, bots: _, end: __, direction: ___, ...design }: Design,
    { agentId, botId, orchestrator }: Assignment,
    state: DesignState,
  ): ShownDesign => ({
    ...design,
    state,
    designer: { agentId, botId, orchestrator },
    builder: { requestId: build.requestId, botId: build.bot?.id },
  });

  // A design with all that a decision needs. Only fresh answers count.
  async function find(id: string) {
    const design = designs.get(id);
    if (!design || !projects.assignment(id))
      throw new Refusal(404, "This design is no longer available.");
    const catalog = await directory();
    const project = findLinked(projects, catalog, design.projectId, "read");
    if ("status" in project)
      throw new Refusal(project.status, project.body.error);
    // A tool can have listed the designer since the last refresh.
    if (!projects.assignment(id)!.agentId) await linkedAgents(catalog);
    const launch = projects.assignment(id)!;
    const seen = await look(design, launch, catalog, project.sourceId);
    return { design, launch, catalog, project, ...seen };
  }

  type Found = Awaited<ReturnType<typeof find>>;

  const waitFor = ({ note }: { note?: string }) =>
    note ?? "The designer is working. Wait until it ends.";

  // Why a version cannot take the place of the approved one now.
  function whyKept({ launch, catalog }: Found) {
    const working = workOf(launch, catalog);
    return working && waitFor(working);
  }

  // The files beside the design where Git shows nothing.
  async function extras({ design, place, project }: Found) {
    const files = place
      ? await hiddenFiles(place, design.path, project.sourceId).catch(() => [])
      : [];
    return files.length
      ? [
          `The worktree also has ${shortList(files)}. Git ignores ${files.length > 1 ? "them, so they" : "it, so it"} will not be in the pull request.`,
        ]
      : [];
  }

  // Why the builder cannot start now, with or without a design. The launch checks the
  // worktree again.
  async function whyBlocked({
    design,
    launch,
    catalog,
    project,
    place,
    state,
  }: Found): Promise<string | undefined> {
    const branch = launchBranch(design.build.requestId);
    if (state.kind === "working") return waitFor(state);
    if (catalog.errors.length) return uncheckedTools(catalog);
    const linked = findLinked(projects, catalog, project.id);
    if ("status" in linked) return linked.body.error;
    if (!place)
      return "The worktree of this design is gone, so the builder cannot work there. Stop here, then start the task again.";
    const moved = `The worktree of this design is not on its branch any more. Run git switch ${branch} there, then try again.`;
    const unread =
      "Git could not read the worktree of this design. Run git status there to see why.";
    try {
      // The rules of its own .gitignore can differ from those of the main checkout.
      const visible = await hideSpec(place, design.path, "HEAD");
      if (visible) return visible;
      const found = await findDesigned(
        catalog,
        project.sourceId,
        branch,
        launch.orchestrator,
        projects.allAssignments(),
        projects.publications(),
      );
      if (!("reason" in found)) return found.id === place ? undefined : moved;
      switch (found.reason) {
        case worktreeReasons.none:
          return moved;
        case worktreeReasons.unreadable:
          return unread;
        case worktreeReasons.occupied:
          return "Another agent works in the worktree of this design. Wait until it ends.";
        case hasCommits:
          return "The designer made a commit, and it would be in the pull request. Undo it in the worktree, or ask the designer to, then try again.";
        case worktreeReasons.dirty: {
          const files = await changedFiles(place);
          return `The designer also changed ${files.length ? shortList(files) : "other files"}. Undo this in the worktree, or ask the designer to, then try again.`;
        }
        default:
          return found.reason;
      }
    } catch (error) {
      return error instanceof Refusal ? error.message : unread;
    }
  }

  // The bots of the start that are not the same any more.
  const changes = (design: Design) =>
    design.bots.flatMap((saved) => {
      const now = bots.list().find((b) => b.id === saved.id);
      if (now && !now.deleted && sameBot(now, saved)) return [];
      return `${now?.name ?? saved.name} ${!now || now.deleted ? "was deleted" : "changed"} since you started the design. The start keeps what you chose then.`;
    });

  // The copy that the owner approved last for the task, also of an earlier design.
  function approvedOf({ taskId, id }: Design) {
    const [copy] = designs
      .all()
      .filter((d) => d.taskId === taskId)
      .flatMap((d) => {
        const end = decisionOn(d, projects);
        return end?.kind === "approved" ? [{ ...end, id: d.id }] : [];
      });
    if (!copy) return;
    const { text, version, at } = copy;
    return {
      text,
      version,
      at,
      ...(copy.id !== id && { earlier: true as const }),
    };
  }

  async function read(id: string): Promise<DesignDetail> {
    const found = await find(id);
    const { design, launch, now, place, state } = found;
    const open = isOpen({ state });
    const changed = state.kind === "approved" && state.changed;
    return {
      design: show(design, launch, state),
      now,
      approved: approvedOf(design),
      file: place && `${place}/${design.path}`,
      blocked: open
        ? await whyBlocked(found)
        : changed
          ? whyKept(found)
          : undefined,
      notes: open ? [...(await extras(found)), ...changes(design)] : [],
    };
  }

  // The bots that the build names, as they are now.
  function botsIn({ bot, workflow }: ApprovedLaunch) {
    const ids = [
      ...[bot, ...(workflow?.review ?? []).map((r) => r.bot)],
      ...[workflow?.fix?.bot, workflow?.conflicts?.bot],
    ].map((b) => b?.id);
    return bots.list().filter((b) => ids.includes(b.id));
  }

  async function begin({ request, build }: Start, askedAt: string) {
    const { requestId: id, projectId, taskId } = request;
    const write = (design: Design, catalog: Catalog, keep?: () => () => void) =>
      start(request, catalog, {
        askedAt,
        design: { file: design.path, branchOf: build.requestId, keep },
      });
    // The answer to an earlier request may have been lost.
    const known = designs.get(id);
    if (known)
      return isDeepStrictEqual(known.build, build)
        ? write(known, await directory())
        : refuse(409, "This launch ID was already used.");
    const isNew = (r: Omit<ApprovedLaunch, "workflow">) =>
      ![r.prNumber, r.revision, r.existingAgentId, r.worktreeId].some(Boolean);
    if (
      !taskId ||
      !isNew(request) ||
      !isNew(build) ||
      !isDesigner(request.profile) ||
      request.design?.kind !== "write" ||
      build.design?.kind !== "follow" ||
      !canFollow(build) ||
      build.taskId !== taskId ||
      build.projectId !== projectId
    )
      return refuse(400, "Check the designer and the builder, then try again.");
    if (request.orchestrator !== build.orchestrator)
      return refuse(
        409,
        "The designer and the builder share a worktree, so they need the same tool. Choose one for both in Details.",
      );
    // It must be the same one when the builder starts, which can be days later.
    if (!build.account)
      return refuse(400, "Choose an account for the builder in Details.");
    if (
      [build.requestId, ...stepIds(build.workflow ?? {})].includes(id) ||
      projects.assignment(build.requestId)
    )
      return refuse(409, "This launch ID was already used.");
    const catalog = await directory();
    const checked = await start(build, catalog, {
      check: true,
      design: { file: "" },
    });
    if (!("title" in checked.body)) return checked;
    if (request.instructions.trim()) {
      const undesigned = await start(
        withoutDesign(build, request.instructions),
        catalog,
        { check: true, asApproved: true, design: { file: "" } },
      );
      if (undesigned.status !== 200) return undesigned;
    }
    const { title } = checked.body;
    const project = findLinked(projects, catalog, projectId);
    if ("status" in project) return project;
    const { sourceId } = project;
    let path;
    try {
      const base = await defaultBranch(sourceId);
      if (!base) return refuse(409, noDefaultBranch);
      path = await nameSpec(sourceId, base, title);
      // Projects of one repository can share the rules.
      const same = new Set(
        projects
          .list()
          .filter((p) => p.repository === project.repository)
          .map((p) => p.id),
      );
      const known = designs.all().filter((d) => same.has(d.projectId));
      await narrowRules(
        sourceId,
        base,
        known.map((d) => d.path),
      );
      // Before the designer writes it, so that no command can ever add it.
      const visible = await hideSpec(sourceId, path, base);
      if (visible) return refuse(409, visible);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      return refuse(
        502,
        "Git could not prepare the file of the design in this project, so Ducky started nothing. Try again.",
      );
    }
    const design: Design = {
      ...{ id, projectId, taskId, title, path, build },
      direction: request.instructions,
      createdAt: askedAt,
      bots: botsIn(build),
    };
    // Two new worktrees at once can fail on the lock of the Git config.
    const started = await alone("start " + sourceId, () =>
      write(design, catalog, () =>
        designs.add(design, (other) => !decisionOn(other, projects)),
      ),
    );
    const place = projects.assignment(id)?.workspaceId;
    // The page says it when this fails, because the check of the builder does it again.
    if (place) await hideSpec(place, path, "HEAD").catch(() => {});
    return started;
  }

  async function decide(request: Decision, askedAt: string): Promise<Answer> {
    const { id, type } = request;
    const found = await find(id);
    const { design, now, place, state, catalog } = found;
    const { build } = design;
    const end = decisionOn(design, projects);
    const version = type === "approve" ? request.version : undefined;
    // Another click was first.
    if (
      end &&
      (end.kind === "approved"
        ? end.version === version
        : end.kind === "skipped" && type === "skip")
    )
      return ok({ assignment: projects.assignment(build.requestId) });
    if (end && !(end.kind === "approved" && type === "approve"))
      return refuse(
        409,
        end.kind === "stopped"
          ? "This design was stopped, so nothing can start from it. Start the task again."
          : "The builder already started from this design.",
      );
    if (version && now?.version !== version)
      return refuse(
        409,
        now
          ? "The design changed since the page showed it. Nothing was started. Read the new version, then approve it."
          : (state.kind === "missing" && state.reason) ||
              (state.kind === "working" && (await whyBlocked(found))) ||
              "The file of this design is gone.",
      );
    const decision =
      version && now
        ? { kind: "approved" as const, at: askedAt, ...now }
        : { kind: "skipped" as const, at: askedAt };
    if (end) {
      const kept = whyKept(found);
      if (kept) return refuse(409, kept);
      designs.setEnd(id, decision);
      return ok();
    }
    const blocked = await whyBlocked(found);
    if (blocked)
      return refuse(
        catalog.errors.length || ("unread" in state && state.unread)
          ? 502
          : 409,
        blocked,
      );
    designs.setEnd(id, decision);
    try {
      return await start(
        {
          ...(type === "skip" ? withoutDesign(build, design.direction) : build),
          worktreeId: place,
        },
        catalog,
        {
          ...{ asApproved: true, approvedBot: true, approvedSteps: true },
          askedAt,
          design: {
            file: design.path,
            async refuse() {
              if (!version) return;
              const last = await readSpec(place!, design.path);
              if (!("version" in last) || last.version !== version)
                return "The design changed just now. Nothing was started. Read the new version, then approve it.";
            },
          },
        },
      );
    } finally {
      if (!projects.assignment(build.requestId)) designs.setEnd(id);
    }
  }

  function stop(id: string) {
    const end = decisionOn(designs.get(id)!, projects);
    if (end && end.kind !== "stopped")
      return refuse(409, "The builder already started from this design.");
    if (!end)
      designs.setEnd(id, { kind: "stopped", at: new Date().toISOString() });
    return ok();
  }

  async function open(id: string) {
    const { catalog, design, launch, place } = await find(id);
    const { orchestrator } = launch;
    const name = orchestratorNames[orchestrator];
    const tool = services.orchestrators.find((o) => o.id === orchestrator);
    if (!tool?.openFile)
      return refuse(
        409,
        `${name} cannot open a file. Open the designer in ${name} instead.`,
      );
    if (!place) return refuse(409, "The worktree of this design is gone.");
    const handle = catalog.workspaces.get(place)?.handles[orchestrator];
    if (!handle) return refuse(409, unknownProject(orchestrator, catalog));
    try {
      await tool.openFile(handle, design.path);
    } catch {
      return refuse(
        502,
        `${name} did not open the file. Check that ${name} is open on your Mac, then try again.`,
      );
    }
    return ok();
  }

  return {
    // The latest design of each task, for the overview.
    async shown(
      catalog: Catalog,
      visible: DuckyProject[],
    ): Promise<ShownDesign[]> {
      const found = await Promise.all(
        designs.latest().map(async (design) => {
          const project = visible.find((p) => p.id === design.projectId);
          const launch = projects.assignment(design.id);
          if (!project || !launch) return [];
          const { sourceId } = project;
          const { state } = await look(design, launch, catalog, sourceId);
          return [show(design, launch, state)];
        }),
      );
      return found.flat();
    },
    read,
    async handle(request: DesignRequest): Promise<Answer> {
      const askedAt = new Date().toISOString();
      const taskId =
        request.type === "start"
          ? request.request.taskId
          : designs.get(request.id)?.taskId;
      if (request.type !== "start" && !taskId)
        return refuse(404, "This design is no longer available.");
      if (request.type === "open") return open(request.id);
      // One change at a time, so that two clicks start one agent.
      return alone("design " + taskId, async () => {
        switch (request.type) {
          case "start":
            return begin(request, askedAt);
          case "stop":
            return stop(request.id);
          default:
            return decide(request, askedAt);
        }
      });
    },
  };
}
