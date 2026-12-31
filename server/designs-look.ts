import { countWords } from "../shared/designs.ts";
import { chiefOfSteps } from "../shared/talks.ts";
import { shownBlocks } from "../shared/workflows-runs.ts";
import { openBlock } from "../shared/blocked.ts";
import { isLaunchBranch } from "../shared/launch.ts";
import { agentOf, endOf } from "../shared/launches.ts";
import {
  type Design,
  type DesignState,
  type OpinionState,
  type ShownDesign,
} from "../shared/schema/designs.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { orchestratorNames } from "../shared/schema/tools.ts";
import { type Services } from "./services.ts";
import { resumedAt } from "../shared/services.ts";
import { whyOwner } from "./blocks.ts";
import { type isGone } from "./computers/disk.ts";
import { isAway } from "./computers/away.ts";
import { noAnswer } from "./computers/words.ts";
import { nameIn } from "./elsewhere.ts";
import { decisionOn, shownPart } from "./decisions.ts";
import { hiddenIn } from "./linked.ts";
import { unsureTools } from "./messages.ts";
import { type Catalog } from "./orchestrators/index.ts";
import {
  agentHours,
  timeOf,
  awayTimes,
  whyHeldTooLong,
  whyOverdue,
  workOf as timesOf,
} from "./overdue.ts";
import { type readSpec, type Spec } from "./specs.ts";
import { type Stores } from "./storage/index.ts";
import { workAt } from "./works.ts";

// What a design is now: what its designer and its second opinion do, and its text.

// What is true about a design now.
type Seen = {
  state: DesignState;
  // Its worktree. Absent once it is gone.
  place?: string;
  // Absent when there is no file that Ducky can show.
  now?: Spec;
};

export function createLooking(
  services: Pick<Services, "computers" | "disk">,
  stores: Stores,
  outside: { readSpec: typeof readSpec; isGone: typeof isGone },
  // The designers whose last words nobody but the owner reads, and when each one last did
  // something.
  left: Map<string, string>,
  // The designs that waited only for an approval when somebody last looked.
  written: Set<string>,
) {
  const { disk } = services;
  const { bots, projects } = stores;
  const { backAt } = awayTimes(services, stores);
  const { isGone, readSpec } = outside;

  const failed = ({ agentId }: Assignment, { agents }: Catalog) =>
    agents.find((a) => a.id === agentId)?.status === "failed" || undefined;

  const nameOf = (id: string | undefined, other: string) =>
    bots.list().find((b) => b.id === id)?.name ?? other;

  const messagesTo = ({ agentId }: Assignment) =>
    agentId ? projects.messagesTo(agentId) : [];

  // The last thing that an agent was asked. A message that Ducky sent to it is its work too.
  const lastOf = (launch: Assignment, messages = messagesTo(launch)) =>
    messages
      .filter((a) => a.status !== "failed")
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
    const assignments = messagesTo(launch);
    const work = { agents: catalog.agents, assignments, errors };
    if (endOf(lastOf(launch, assignments), work) !== undefined) return;
    return working(
      agentOf(launch, work)?.status === "waiting"
        ? `${who} waits for an answer or a permission. Answer it in ${tool}.`
        : undefined,
    );
  }

  // Its file, or that nobody can tell now. One computer must not hide the other projects.
  async function readAt(
    place: string | undefined,
    path: string,
    who?: string,
  ): Promise<{ away?: unknown; found?: Awaited<ReturnType<typeof readSpec>> }> {
    if (!place) return {};
    try {
      return { found: await readSpec(disk, place, path, who) };
    } catch (error) {
      if (isAway(error)) return { away: error };
      throw error;
    }
  }

  // Its file is on a computer that does not answer, which says nothing about the design.
  const unreadOn = ({ computer }: Assignment, error: unknown) => ({
    ...{ kind: "working" as const, unread: true as const },
    note: noAnswer(nameIn(services, computer), error),
  });

  // Whether an agent did not end in its time. Not while it waits for the owner in its tool.
  function isLate(design: Design, launch: Assignment) {
    const project = projects.list().find((p) => p.id === design.projectId);
    const { since, waitsForYou } = timesOf([launch]);
    return (
      !waitsForYou &&
      !!whyOverdue(
        ...(["agent", Date.now(), since] as const),
        ...[project ? resumedAt(project) : 0, backAt(launch.computer)],
      )
    );
  }

  // The same state, or why the owner has to look at an agent that is at work for too long.
  function limited<T extends DesignState | OpinionState>(
    state: T,
    design: Design,
    launch: Assignment,
    who: string,
  ): T | { kind: "missing"; reason: string } {
    if (state.kind !== "working") return state;
    if (state.unread) {
      // Never from the launch, because the owner can have had to act until now.
      const { since, unseen } = design.hold ?? {};
      return unseen &&
        whyOverdue(
          ...(["agent", Date.now(), timeOf(since)] as const),
          backAt(launch.computer),
        )
        ? {
            kind: "missing",
            reason: `Ducky could not check this design for ${agentHours} hours. Check its tool.`,
          }
        : state;
    }
    const last = lastOf(launch);
    return isLate(design, last)
      ? {
          kind: "missing",
          reason: `${who} did not end after ${agentHours} hours. Check it, or stop here.`,
        }
      : state;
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
    const gone = !known || (await isGone(disk, known).catch(() => false));
    const place = gone ? undefined : known;
    const { away, found } = await readAt(place, design.path);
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
    const working =
      workOf(launch, catalog) ?? (away ? unreadOn(launch, away) : undefined);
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
    if (state.kind !== "missing" && state.kind !== "working") return seen;
    // Whatever its question waits for, nobody sees it while its tool does not answer.
    const now = limited(state, design, launch, "The designer");
    if ("unread" in state && state.unread && now.kind === "missing")
      return { ...seen, state: now };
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
      const look = projects.assignment(open.block.id);
      const isWaiting =
        at.kind === "sent" ? !projects.assignment(at.requestId) : !look;
      const why = isWaiting
        ? design.waits && whyHeldTooLong(design.waits, Date.now())
        : at.kind !== "sent" &&
          isLate(design, look!) &&
          `The Chief of Staff did not answer after ${agentHours} hours.`;
      if (why)
        return {
          ...seen,
          state: {
            kind: "missing",
            reason: why,
          },
        };
      if (at.kind !== "sent")
        return { ...seen, state: { kind: "working", looked: true, note } };
      if (isWaiting) return { ...seen, state: { kind: "working", note } };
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
      : { ...seen, state: now };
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
    const { away, found } = await readAt(place, path, who);
    const working =
      workOf(launch, catalog, who) ??
      (away ? unreadOn(launch, away) : undefined);
    if (working) {
      const state = limited(working, design, launch, "The second opinion");
      return { path, who, shown: { ...shown, state } };
    }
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
  // A design that somebody decided about, as the history shows it. It asks nothing, so it
  // does not say if the file changed since.
  function asDecided(design: Design): ShownDesign | undefined {
    const end = decisionOn(design, projects);
    const launch = projects.assignment(design.id);
    if (!end || !launch) return;
    const { build, blocks, ...rest } = design;
    const started = (id: string) => !!projects.assignment(id);
    return {
      ...shownPart({ build, ...rest }),
      blocks: blocks && shownBlocks(blocks, started),
      designer: by(launch),
      state: end.kind === "approved" ? { kind: end.kind, at: end.at } : end,
      byLead: (end.kind === "approved" && end.by === "lead") || undefined,
      opinion: lastOpinion(design)?.shown,
      chief: chiefOfSteps(build.workflow),
      builder: { requestId: build.requestId, botId: build.bot?.id },
    };
  }

  return {
    by,
    failed,
    hear,
    asDecided,
    lastOf,
    lastOpinion,
    look,
    lookWithBlocks,
    nameOf,
    workOf,
  };
}
