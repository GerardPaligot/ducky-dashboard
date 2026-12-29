import { hasCode } from "../shared/tasks.ts";
import { chiefOfSteps } from "../shared/talks.ts";
import { isDeepStrictEqual } from "node:util";
import { nextOf } from "../shared/approval.ts";
import { openBlock } from "../shared/blocked.ts";
import { sameBot } from "../shared/bots.ts";
import { lookingNote } from "../shared/schema/blocks.ts";
import {
  challengerJob,
  changeMessage,
  countWords,
  designs as isDesigner,
  isOpen,
  opinionMessage,
} from "../shared/designs.ts";
import {
  isLaunchBranch,
  launchBranch,
  worktreeReasons,
} from "../shared/launch.ts";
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
import { settledSteps, shownBlocks } from "../shared/workflows-runs.ts";
import { canFollow } from "../shared/workflows-steps.ts";
import { type Agents } from "./agents.ts";
import { isGone } from "./cleanup-git.ts";
import { approverIn, decisionOn, returning } from "./decisions.ts";
import { readyAgents } from "./launch-agents.ts";
import { type Planning } from "./launch-planning.ts";
import { stepIds } from "./launch-steps.ts";
import { launch } from "./launch.ts";
import { findLinked, hiddenIn, seenBy } from "./linked.ts";
import { uncheckedTools, unknownProject, unsureTools } from "./messages.ts";
import {
  cleanCheckout,
  defaultBranch,
  type Catalog,
  type Directory,
  noDefaultBranch,
} from "./orchestrators/index.ts";
import { Refusal } from "./refusal.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import {
  hiddenFiles,
  hideSpec,
  nameOpinion,
  nameSpec,
  narrowRules,
  readSpec,
  type Spec,
} from "./specs.ts";
import { type Stores } from "./storage/index.ts";
import { whyOwner } from "./blocks.ts";
import { workAt } from "./works.ts";
import { alone, findDesigned, hasCommits } from "./worktrees.ts";

type Start = Extract<DesignRequest, { type: "start" }>;

type Decision = Extract<DesignRequest, { type: "approve" | "skip" }>;

type Challenge = Extract<DesignRequest, { type: "challenge" }>;

type Send = Extract<DesignRequest, { type: "send" }>;

type Change = Extract<DesignRequest, { type: "change" }>;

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
  workflow: build.workflow && settledSteps(build.workflow, false),
  instructions,
});

// What differs for a design that no click started.
export type HowDesigned = Pick<
  Planning,
  | "always"
  | "approvedBot"
  | "approvedSteps"
  | "asApproved"
  | "askedAt"
  | "corrects"
  | "fillReview"
  | "gate"
  | "planned"
  | "readyAt"
  | "rules"
>;

// Starts a task with a design, and its builder after the approval. `approvals.ts` decides
// when the Chief of Staff gives it. Without it, only a click does.
export function createDesigns(
  services: Services,
  stores: Stores,
  linkedAgents: Agents["linkedAgents"],
  directory: Directory,
  projectSnapshot: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<Snapshot>,
  fillEnd: NonNullable<Planning["fillEnd"]>,
  fillReport: NonNullable<Planning["fillReport"]>,
) {
  const { bots, designs, projects, workflows } = stores;
  const { git } = services;
  const started = (requestId: string) => !!projects.assignment(requestId);
  // The designers whose last words nobody but the owner reads, and when each one last did
  // something.
  const left = new Map<string, string>();
  // The designs that waited only for an approval when somebody last looked.
  const written = new Set<string>();
  const start = (value: unknown, catalog: Catalog, how: Planning) =>
    launch(
      services,
      projects,
      bots,
      workflows,
      designs,
      catalog,
      directory,
      projectSnapshot,
      value,
      { ...how, fillEnd, fillReport },
    );

  const failed = ({ agentId }: Assignment, { agents }: Catalog) =>
    agents.find((a) => a.id === agentId)?.status === "failed" || undefined;

  const nameOf = (id: string | undefined, other: string) =>
    bots.list().find((b) => b.id === id)?.name ?? other;

  // The last thing that an agent was asked. A message that Ducky sent to it is its work too.
  const lastOf = (launch: Assignment, assignments: Assignment[]) =>
    assignments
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

  // What the designer or the teammate who challenges it does. Undefined once it ended.
  function workOf(launch: Assignment, catalog: Catalog, who = "The designer") {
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
    if (endOf(lastOf(launch, assignments), work) !== undefined) return;
    return working(
      agentOf(launch, work)?.status === "waiting"
        ? `${who} waits for an answer or a permission. Answer it in ${tool}.`
        : undefined,
    );
  }

  async function look(
    design: Design,
    launch: Assignment,
    catalog: Catalog,
    sourceId: string,
  ): Promise<Seen> {
    let known = launch.workspaceId;
    if (!known) {
      // The start was not confirmed, so only its branch says where it is. With several,
      // nothing does.
      const found = [...((await catalog.worktrees(sourceId)) ?? [])].filter(
        ([, tree]) => isLaunchBranch(design.build.requestId, tree.branch),
      );
      if (found.length === 1) known = found[0][0];
    }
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

  // The same with the question of its designer, which the Chief of Staff or the owner answers.
  async function lookWithBlocks(
    ...[design, launch, catalog, sourceId]: Parameters<typeof look>
  ): Promise<Seen> {
    const seen = await look(design, launch, catalog, sourceId);
    const { state } = seen;
    const isMissing = state.kind === "missing";
    if (state.kind === "review") written.add(design.id);
    else written.delete(design.id);
    if (!isMissing && state.kind !== "working") return seen;
    const open = openBlock(design);
    // Else its designer went on, and the next check sees it.
    if (open && (isMissing || open.block.asked || state.unread)) {
      const { note } = design.waits ?? {};
      const at = open.state;
      if (at.kind === "asks")
        return {
          ...seen,
          state: {
            ...{ kind: "missing", asks: true },
            reason: at.question ?? at.reason,
          },
        };
      if (at.kind !== "sent")
        return { ...seen, state: { kind: "working", looked: true, note } };
      if (!projects.assignment(at.requestId))
        return { ...seen, state: { kind: "working", note } };
    }
    // Nobody read its last words yet, and they can be a question for the Chief of Staff.
    const agent = catalog.agents.find((a) => a.id === launch.agentId);
    const run = workAt(stores, design.build.requestId);
    return isMissing &&
      !state.failed &&
      seen.place &&
      agent &&
      left.get(design.id) !== agent.updatedAt &&
      run &&
      !whyOwner(stores, run)
      ? {
          ...seen,
          state: {
            kind: "working",
            note: "Ducky reads the last answer of the designer.",
          },
        }
      : seen;
  }

  const by = ({ agentId, botId, orchestrator }: Assignment) => ({
    ...{ agentId, botId, orchestrator },
  });

  // Who gave the second opinion about a design, without what it became.
  function lastOpinion({ opinions }: Design) {
    const last = opinions?.at(-1);
    const launch = last && projects.assignment(last.id);
    if (!launch) return;
    const { id, message, path, version } = last;
    const shown = {
      ...{ id, version, by: by(launch) },
      sentAt: message && projects.assignment(message)?.createdAt,
    };
    return { launch, path, shown };
  }

  // The second opinion about a design. `text` once its teammate ended.
  async function hear(design: Design, catalog: Catalog, place?: string) {
    const last = lastOpinion(design);
    if (!last) return;
    const { launch, path, shown } = last;
    const who = nameOf(launch.botId, "The teammate");
    const working = workOf(launch, catalog, who);
    if (working) return { path, who, shown: { ...shown, state: working } };
    const found = place ? await readSpec(place, path, who) : undefined;
    if (found && "text" in found) {
      const state = { kind: "ready" as const, failed: failed(launch, catalog) };
      return { path, who, shown: { ...shown, state }, text: found };
    }
    const state = {
      ...{ kind: "missing" as const, failed: failed(launch, catalog) },
      reason:
        found?.reason ??
        "The worktree of this design is gone, and the opinion with it.",
    };
    return { path, who, shown: { ...shown, state } };
  }

  // Who decides now, and what the page says meanwhile.
  function decisionsOf(
    design: Design,
    state: DesignState,
  ): Pick<ShownDesign, "byLead" | "decides" | "note" | "starting"> {
    const { checks, end, hold } = design;
    const note = hold?.note;
    if (
      state.kind !== "working" &&
      state.kind !== "review" &&
      state.kind !== "missing"
    )
      return {
        note,
        byLead: (end?.kind === "approved" && end.by === "lead") || undefined,
      };
    const sourceId = projects
      .list()
      .find((p) => p.id === design.projectId)?.sourceId;
    const lead = !!sourceId && approverIn(stores, sourceId).by === "lead";
    if (!checks || !lead) return { decides: "you" };
    if (state.kind === "working") return { decides: "lead" };
    if (state.kind === "missing" || state.failed) return { decides: "you" };
    const next = nextOf(design, state.version, { lead, started });
    return next.kind === "you"
      ? { decides: "you" }
      : {
          ...{ decides: "lead", note },
          starting: next.kind === "start" || undefined,
        };
  }

  // Why the builder waits for the owner, and nothing else says it.
  function stuckAt({ build, returns }: Design) {
    const last = returns?.at(-1);
    const run = workflows.run(build.requestId);
    if (!last?.failed || last.settled || (run && !run.dismissed)) return;
    const agentId = projects.assignment(build.requestId)?.agentId;
    const isAnswered = projects
      .allAssignments()
      .some(
        (a) =>
          a.existingAgentId === agentId &&
          Date.parse(a.createdAt) > Date.parse(last.at),
      );
    return isAnswered ? undefined : last.failed;
  }

  const show = (
    {
      build,
      always: _,
      bots: __,
      end: ___,
      direction: ____,
      opinions: _____,
      corrects: __________,
      rules: ______,
      hold: _______,
      waits: ________,
      restored: _________,
      blocks,
      ...rest
    }: Design,
    design: Design,
    launch: Assignment,
    state: DesignState,
    heard?: { shown: ShownDesign["opinion"] },
  ): ShownDesign => ({
    ...rest,
    ...{ blocks: blocks && shownBlocks(blocks, started), designer: by(launch) },
    ...{ state, ...decisionsOf(design, state), stuck: stuckAt(design) },
    ...{ opinion: heard?.shown, chief: chiefOfSteps(build.workflow) },
    builder: { requestId: build.requestId, botId: build.bot?.id },
  });

  // A design with all that a decision needs. Only fresh answers count.
  async function find(id: string, listed?: Catalog) {
    const design = designs.get(id);
    if (!design || !projects.assignment(id))
      throw new Refusal(404, "This design is no longer available.");
    const catalog = listed ?? (await directory());
    const project = findLinked(projects, catalog, design.projectId, "read");
    if ("status" in project)
      throw new Refusal(project.status, project.body.error);
    // A tool can have listed the designer since the last refresh.
    if (!projects.assignment(id)!.agentId) await linkedAgents(catalog);
    const launch = projects.assignment(id)!;
    const seen = await lookWithBlocks(
      ...([design, launch, catalog, project.sourceId] as const),
    );
    const heard = await hear(design, catalog, seen.place);
    return { design, launch, catalog, project, heard, ...seen };
  }

  type Found = Awaited<ReturnType<typeof find>>;

  const waitFor = ({ looked, note }: { looked?: true; note?: string }) =>
    looked
      ? `${lookingNote} at the question of the designer. Wait until it answered, or stop here.`
      : (note ?? "The designer is working. Wait until it ends.");

  // Why a version cannot take the place of the approved one now.
  function whyKept({ launch, catalog }: Found) {
    const working = workOf(launch, catalog);
    return working && waitFor(working);
  }

  // The files beside the design where Git shows nothing.
  async function extras({ design, place, project }: Found) {
    const opinions = design.opinions?.map((o) => o.path);
    const files = place
      ? (
          await hiddenFiles(git, place, design.path, project.sourceId).catch(
            () => [],
          )
        ).filter((name) => !opinions?.includes(name))
      : [];
    return files.length
      ? [
          `The worktree also has ${shortList(files)}. Git ignores ${files.length > 1 ? "them, so they" : "it, so it"} will not be in the pull request.`,
        ]
      : [];
  }

  // Why the builder cannot start now, with or without a design. The launch checks the
  // worktree again. `passes` when nobody has to do something about it.
  async function whyBlocked({
    design,
    launch,
    catalog,
    project,
    place,
    state,
    heard,
  }: Found): Promise<{ reason: string; passes?: true } | undefined> {
    const later = (reason: string) => ({ reason, passes: true as const });
    // Ducky cannot tell which of the two did it.
    const who = heard ? "An agent" : "The designer";
    const asked = heard ? "the agent" : "the designer";
    const { requestId } = design.build;
    if (state.kind === "working") return later(waitFor(state));
    if (heard?.shown.state.kind === "working")
      return later(
        heard.shown.state.note ??
          `${heard.who} gives a second opinion in the worktree of this design. Wait until it ends, or stop it.`,
      );
    const seen = seenBy(project, catalog);
    if (seen.errors.length) return later(uncheckedTools(seen));
    const linked = findLinked(projects, catalog, project.id);
    if ("status" in linked) return later(linked.body.error);
    if (!place)
      return {
        reason:
          "The worktree of this design is gone, so the builder cannot work there. Stop here, then start the task again.",
      };
    // The builder has its own work there, and only gets a message.
    if (returning(design, projects)) return;
    const moved = async () => {
      const name = launchBranch(requestId);
      const [branch = name] = await git.branchesOf(project.sourceId, name);
      return {
        reason: `The worktree of this design is not on its branch any more. Run git switch ${branch} there, then try again.`,
      };
    };
    const unread = later(
      "Git could not read the worktree of this design. Run git status there to see why.",
    );
    try {
      // The rules of its own .gitignore can differ from those of the main checkout.
      const visible = await hideSpec(git, place, design.path, "HEAD");
      if (visible) return { reason: visible };
      const found = await findDesigned(
        git,
        catalog,
        project.sourceId,
        requestId,
        place,
        launch.orchestrator,
        projects.allAssignments(),
        projects.publications(),
        !hasCode(project),
      );
      if (!("reason" in found)) return;
      switch (found.reason) {
        case worktreeReasons.none:
          return await moved();
        case worktreeReasons.unreadable:
          return unread;
        case worktreeReasons.occupied:
          return later(
            "Another agent works in the worktree of this design. Wait until it ends.",
          );
        case hasCommits:
          return {
            reason: `${who} made a commit, and it would be in the pull request. Undo it in the worktree, or ask ${asked} to, then try again.`,
          };
        case worktreeReasons.dirty: {
          const files = await git.uncommittedFiles(place);
          return {
            reason: `${who} also changed ${files.length ? shortList(files) : "other files"}. Undo this in the worktree, or ask ${asked} to, then try again.`,
          };
        }
        default:
          return { reason: found.reason };
      }
    } catch (error) {
      return error instanceof Refusal ? { reason: error.message } : unread;
    }
  }

  const decided = "The builder already started from this design.";

  // Why the designer cannot get the opinion now. The launch checks it again. `clean` when
  // Git just said so about the worktree.
  async function whyUnsendable(found: Found, clean = false) {
    const { catalog, heard, launch, place, project, state } = found;
    if (!isOpen({ state }))
      return state.kind === "stopped" ? "This design was stopped." : decided;
    if (heard?.shown.sentAt) return "This opinion was already sent.";
    if (state.kind === "working") return waitFor(state);
    const seen = seenBy(project, catalog);
    if (seen.errors.length) return uncheckedTools(seen);
    const linked = findLinked(projects, catalog, project.id);
    if ("status" in linked) return linked.body.error;
    const name = nameOf(launch.botId, "The designer");
    const ready = await readyAgents(
      projects,
      project,
      catalog,
      projects.allAssignments(),
    );
    if (!ready.some((a) => a.id === launch.agentId))
      return `${name} cannot take a message from Ducky now. Copy the opinion, and give it to ${name} in ${orchestratorNames[launch.orchestrator]}.`;
    if (!place || !(clean || (await cleanCheckout(git, place))))
      return "The worktree of this design has other changes. Undo them there, then try again.";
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
        // One that came back is still what the builder has.
        const { end } = started(d.build.requestId) ? d : {};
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
    const { design, heard, launch, now, place, state } = found;
    const open = isOpen({ state });
    const { path, text } = heard ?? {};
    const changed = state.kind === "approved" && state.changed;
    const blocked = open
      ? (await whyBlocked(found))?.reason
      : changed
        ? whyKept(found)
        : undefined;
    return {
      design: show(design, design, launch, state, heard),
      now,
      approved: approvedOf(design),
      opinion: text && {
        ...text,
        message: opinionMessage(design.path, path!),
        // The builder needs a clean worktree too.
        unsendable: await whyUnsendable(found, open && !blocked),
      },
      file: place && `${place}/${design.path}`,
      blocked,
      notes: open ? [...(await extras(found)), ...changes(design)] : [],
    };
  }

  // The bots that the build names, as they are now.
  function botsIn({ bot, workflow }: ApprovedLaunch) {
    const ids = [
      ...[bot, ...(workflow?.review ?? []).map((r) => r.bot)],
      ...[workflow?.fix?.bot, workflow?.conflicts?.bot],
      ...[workflow?.final?.check, workflow?.final?.findings].map((s) => s?.bot),
      workflow?.final?.ci?.bot,
    ].map((b) => b?.id);
    return bots.list().filter((b) => ids.includes(b.id));
  }

  type Parts = Pick<Start, "request" | "build">;

  // Why these two cannot be the designer and the builder of one task.
  function misfit({ request, build }: Parts) {
    const { requestId: id, projectId, taskId } = request;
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
      started(build.requestId)
    )
      return refuse(409, "This launch ID was already used.");
  }

  // Everything about the builder that a start later could find. The answer has the title
  // of the task.
  async function checkBuilder(
    { request, build }: Parts,
    catalog: Catalog,
    {
      approvedBot,
      approvedSteps,
      asApproved,
    }: Pick<Planning, "approvedBot" | "approvedSteps" | "asApproved">,
  ) {
    const how: Planning = {
      ...{ check: true, design: { file: "" }, approvedBot, approvedSteps },
    };
    const checked = await start(build, catalog, { ...how, asApproved });
    if (!("title" in checked.body) || !request.instructions.trim())
      return checked;
    const undesigned = await start(
      withoutDesign(build, request.instructions),
      catalog,
      { ...how, asApproved: true },
    );
    return undesigned.status === 200 ? checked : undesigned;
  }

  async function begin(
    { request, build, always }: Start,
    { askedAt = new Date().toISOString(), rules, ...how }: HowDesigned,
  ) {
    const { requestId: id, projectId, taskId } = request;
    const write = (design: Design, catalog: Catalog, keep?: () => () => void) =>
      start(request, catalog, {
        ...{ ...how, askedAt },
        design: { file: design.path, branchOf: build.requestId, keep },
      });
    // The answer to an earlier request may have been lost.
    const known = designs.get(id);
    if (known)
      return isDeepStrictEqual(known.build, build)
        ? write(known, await directory())
        : refuse(409, "This launch ID was already used.");
    const wrong = misfit({ request, build });
    if (wrong) return wrong;
    const catalog = await directory();
    const checked = await checkBuilder({ request, build }, catalog, how);
    if (!("title" in checked.body)) return checked;
    const { title } = checked.body;
    const project = findLinked(projects, catalog, projectId);
    if ("status" in project) return project;
    const { sourceId } = project;
    let path;
    try {
      const base = await defaultBranch(git, sourceId);
      if (!base) return refuse(409, noDefaultBranch(hasCode(project)));
      path = await nameSpec(git, sourceId, base, title);
      // Projects of one repository can share the rules.
      const same = new Set(
        projects
          .list()
          .filter((p) => p.repository === project.repository)
          .map((p) => p.id),
      );
      const known = designs.all().filter((d) => same.has(d.projectId));
      await narrowRules(
        git,
        sourceId,
        base,
        known.flatMap((d) => [
          d.path,
          ...(d.opinions ?? []).map((o) => o.path),
        ]),
      );
      // Before the designer writes it, so that no command can ever add it.
      const visible = await hideSpec(git, sourceId, path, base);
      if (visible) return refuse(409, visible);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      return refuse(
        502,
        "Git could not prepare the file of the design in this project, so Ducky started nothing. Try again.",
      );
    }
    const design: Design = {
      ...{ id, projectId, taskId: taskId!, title, path, build, always, rules },
      corrects: how.corrects ?? workflows.placeOf(sourceId).corrects ?? "all",
      // The empty list lets the Chief of Staff approve it.
      ...{ checks: [], createdAt: askedAt, bots: botsIn(build) },
      direction: request.instructions,
    };
    // Two new worktrees at once can fail on the lock of the Git config.
    const answer = await alone("start " + sourceId, () =>
      write(design, catalog, () =>
        designs.add(design, (other) => !decisionOn(other, projects)),
      ),
    );
    const place = projects.assignment(id)?.workspaceId;
    // The page says it when this fails, because the check of the builder does it again.
    if (place) await hideSpec(git, place, path, "HEAD").catch(() => {});
    return answer;
  }

  async function isChanged(place: string, path: string, version: string) {
    const last = await readSpec(place, path);
    return !("version" in last) || last.version !== version;
  }

  async function challenge(
    { id, request }: Challenge,
    askedAt: string,
  ): Promise<Answer> {
    const { design: part, requestId } = request;
    const known = projects.assignment(requestId);
    // The answer to an earlier request may have been lost.
    if (known && designs.get(id)!.opinions?.some((o) => o.id === requestId))
      return ok({ assignment: known });
    const found = await find(id);
    const { design, now, place, state } = found;
    if (
      part?.kind !== "challenge" ||
      request.profile !== challengerJob ||
      request.taskId !== design.taskId ||
      request.projectId !== design.projectId ||
      request.prNumber ||
      request.existingAgentId ||
      request.worktreeId
    )
      return refuse(400, "Check the teammate, then try again.");
    const { version } = part;
    if (now && now.version !== version && isOpen({ state }))
      return refuse(
        409,
        "The design changed since the page showed it. Nothing was started. Read the new version, then ask again.",
      );
    if (state.kind !== "review")
      return refuse(
        409,
        (isOpen({ state }) && (await whyBlocked(found))?.reason) ||
          "Only a design that waits for you can get a second opinion.",
      );
    const blocked = await whyBlocked(found);
    if (blocked)
      return refuse(found.catalog.errors.length ? 502 : 409, blocked.reason);
    const earlier = design.opinions ?? [];
    const path = await nameOpinion(
      place!,
      design.path,
      earlier.map((o) => o.path),
    );
    // Before the teammate writes it, so that no command can ever add it.
    const visible = await hideSpec(git, place!, path, "HEAD");
    if (visible) return refuse(409, visible);
    return start({ ...request, worktreeId: place }, found.catalog, {
      askedAt,
      design: {
        ...{ file: design.path, opinion: path },
        branchOf: design.build.requestId,
        keep() {
          designs.change(id, {
            opinions: [...earlier, { id: requestId, path, version }],
          });
          return () => designs.change(id, { opinions: design.opinions });
        },
        refuse: async () =>
          (await isChanged(place!, design.path, version))
            ? "The design changed just now. Nothing was started. Read the new version, then ask again."
            : undefined,
      },
    });
  }

  async function sendOpinion(
    { id, message, requestId, version }: Send,
    askedAt: string,
  ): Promise<Answer> {
    const known = projects.assignment(requestId);
    if (known)
      return designs.get(id)!.opinions?.some((o) => o.message === requestId)
        ? ok({ assignment: known })
        : refuse(409, "This launch ID was already used.");
    const found = await find(id);
    const { catalog, design, heard, launch, project } = found;
    if (
      heard?.text?.version !== version ||
      message !== opinionMessage(design.path, heard.path)
    )
      return refuse(
        409,
        "The opinion changed since the page showed it. Nothing was sent. Read it again, then send it.",
      );
    const problem = await whyUnsendable(found);
    if (problem) return refuse(catalog.errors.length ? 502 : 409, problem);
    const { opinions } = design;
    // A crash can come before the message, and then it does not count as sent.
    designs.change(id, {
      opinions: [
        ...opinions!.slice(0, -1),
        { ...opinions!.at(-1)!, message: requestId },
      ],
    });
    try {
      return await start(
        {
          ...{ requestId, projectId: project.id, taskId: design.taskId },
          ...{ orchestrator: launch.orchestrator, provider: launch.provider },
          ...{ profile: launch.profile, existingAgentId: launch.agentId },
          ...{ includeRelated: false, instructions: "", prompt: message },
        },
        catalog,
        { asApproved: true, askedAt },
      );
    } finally {
      if (!projects.assignment(requestId)) designs.change(id, { opinions });
    }
  }

  // Sends the words of the owner to the designer, who can already have changed files.
  async function sendChange(
    { id, requestId, text, version }: Change,
    askedAt: string,
  ): Promise<Answer> {
    const known = projects.assignment(requestId);
    const found = await find(id);
    const { catalog, design, heard, launch, now, project, state } = found;
    if (known)
      return known.existingAgentId === launch.agentId
        ? ok({ assignment: known })
        : refuse(409, "This launch ID was already used.");
    if (!isOpen({ state }))
      return refuse(
        409,
        state.kind === "stopped" ? "This design was stopped." : decided,
      );
    if (state.kind === "working") return refuse(409, waitFor(state));
    if (heard?.shown.state.kind === "working")
      return refuse(
        409,
        `${heard.who} gives a second opinion about this version. Wait until it ends, or stop it.`,
      );
    if (now?.version !== version)
      return refuse(
        409,
        "The design changed since the page showed it. Nothing was sent. Read the new version first.",
      );
    const agent = catalog.agents.find((a) => a.id === launch.agentId);
    const name = nameOf(launch.botId, "The designer");
    if (!agent)
      return refuse(
        409,
        `${name} is no longer in ${orchestratorNames[launch.orchestrator]}, so nobody can change this design. Edit the file yourself, or stop here and start the task again.`,
      );
    return start(
      {
        ...{ requestId, projectId: project.id, taskId: design.taskId },
        ...{ orchestrator: launch.orchestrator, provider: launch.provider },
        ...{ profile: "block-fixer", existingAgentId: agent.id },
        ...{ includeRelated: false, instructions: "" },
        // The whole message has no place in a record.
        prompt: "What the owner wants to change in a design.",
      },
      catalog,
      {
        ...{ asApproved: true, askedAt },
        blocked: { title: design.title, updatedAt: agent.updatedAt },
        fill: () => changeMessage(design.path, "you", text),
      },
    );
  }

  // `lead` when the Chief of Staff approves it, and what then holds back the builder.
  async function decide(
    request: Decision,
    askedAt: string,
    lead?: Pick<Planning, "gate">,
  ): Promise<Answer> {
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
          : decided,
      );
    if (version && now?.version !== version)
      return refuse(
        409,
        now
          ? "The design changed since the page showed it. Nothing was started. Read the new version, then approve it."
          : (state.kind === "missing" && state.reason) ||
              (state.kind === "working" && (await whyBlocked(found))?.reason) ||
              "The file of this design is gone.",
      );
    const decision =
      version && now
        ? {
            ...{ kind: "approved" as const, at: askedAt, ...now },
            by: lead && ("lead" as const),
          }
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
        catalog.errors.length ||
          ("unread" in state && state.unread) ||
          (lead && blocked.passes)
          ? 502
          : 409,
        blocked.reason,
      );
    const back = returning(design, projects);
    if (back) {
      if (type === "skip") return refuse(409, decided);
      if (version === back.version)
        return refuse(
          409,
          "The bot that builds it says that this version cannot work. Ask for changes first.",
        );
      // Ducky then gives this version to the same agent.
      designs.setEnd(id, decision);
      return ok();
    }
    designs.setEnd(id, decision);
    try {
      return await start(
        {
          ...(type === "skip"
            ? withoutDesign(build, design.direction)
            : {
                ...build,
                workflow: build.workflow && settledSteps(build.workflow, true),
              }),
          worktreeId: place,
        },
        catalog,
        {
          ...{ asApproved: true, approvedBot: true, approvedSteps: true },
          ...{ always: design.always, askedAt, rules: design.rules },
          corrects: design.corrects,
          ...(lead && { ...lead, planned: true }),
          design: {
            file: design.path,
            refuse: async () =>
              version && (await isChanged(place!, design.path, version))
                ? "The design changed just now. Nothing was started. Read the new version, then approve it."
                : undefined,
          },
        },
      );
    } finally {
      if (!projects.assignment(build.requestId)) designs.setEnd(id);
    }
  }

  function stop(id: string) {
    const design = designs.get(id)!;
    const back = returning(design, projects);
    if (back) {
      // Its builder exists, so the owner answers it.
      designs.change(id, {
        returns: [
          ...design.returns!.slice(0, -1),
          { ...back, failed: "You stopped the change of the design." },
        ],
      });
      return ok();
    }
    const end = decisionOn(design, projects);
    if (end && end.kind !== "stopped") return refuse(409, decided);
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
          const { state, place } = await lookWithBlocks(
            design,
            launch,
            catalog,
            sourceId,
          );
          // Finding what it became reads all the launches and its file. After the start
          // of the builder, only the page of the design needs it.
          const heard = ["approved", "skipped"].includes(state.kind)
            ? lastOpinion(design)
            : await hear(design, catalog, place);
          return [show(design, design, launch, state, heard)];
        }),
      );
      return found.flat();
    },
    read,
    find,
    // One design, as the page shows it.
    async view(id: string, catalog: Catalog) {
      const { design, heard, launch, state } = await find(id, catalog);
      return show(design, design, launch, state, heard);
    },
    whyBlocked,
    // A launch that begins with its design when it has a designer.
    async start(value: ApprovedLaunch, catalog: Catalog, how: Planning = {}) {
      const { designer: request, ...build } = value;
      if (!request) return start(build, catalog, how);
      if (!how.check) {
        const { always, ...others } = how;
        return alone("design " + request.taskId, () =>
          begin({ type: "start", request, build, always }, others),
        );
      }
      const wrong = misfit({ request, build });
      if (wrong) return wrong;
      const checked = await checkBuilder({ request, build }, catalog, how);
      return checked.status === 200
        ? start(request, catalog, { ...how, design: { file: "" } })
        : checked;
    },
    // Only inside the turn of its task.
    approve: (id: string, version: string, how: Pick<Planning, "gate">) =>
      decide({ type: "approve", id, version }, new Date().toISOString(), how),
    // What its designer does, before anybody answers it. Undefined once somebody decided, or
    // without its project.
    async follow(design: Design, catalog: Catalog) {
      const launch = projects.assignment(design.id);
      const project = projects.list().find((p) => p.id === design.projectId);
      if (!launch || !project || decisionOn(design, projects)) return;
      const { sourceId } = project;
      const { place, state } = await look(design, launch, catalog, sourceId);
      const agent = catalog.agents.find((a) => a.id === launch.agentId);
      return {
        ...{ agent, place, state },
        last: lastOf(launch, projects.allAssignments()),
      };
    },
    isWritten: (id: string) => written.has(id),
    // The owner reads the last words of this designer.
    leave: (id: string, updatedAt: string) => void left.set(id, updatedAt),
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
        if (request.type === "start")
          return begin(request, { askedAt, always: request.always });
        // At once, also while Ducky answers the designer.
        if (request.type === "stop") return stop(request.id);
        const { build } = designs.get(request.id)!;
        return alone("workflow " + build.requestId, () => {
          switch (request.type) {
            case "challenge":
              return challenge(request, askedAt);
            case "send":
              return sendOpinion(request, askedAt);
            case "change":
              return sendChange(request, askedAt);
            default:
              return decide(request, askedAt);
          }
        });
      });
    },
  };
}

export type DesignEngine = ReturnType<typeof createDesigns>;
