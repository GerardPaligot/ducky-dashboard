// The start of a proposal without a click, after a number of events. Each kind says what an
// event is, and what holds it back beside its place and its account.
import { pausedReason } from "../shared/services.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type ProposalState } from "../shared/schema/proposals.ts";
import { findLinked } from "./linked.ts";
import { runsOn } from "./located.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type createProposals, type Proposing } from "./proposals.ts";
import { type Item } from "./proposals-writing.ts";
import { Refusal } from "./refusal.ts";
import { type Held, type Slots } from "./slots.ts";

const now = () => new Date().toISOString();

// How often Ducky counts the events of a project.
const countedEvery = 60 * 60_000;

export type Queued<T extends Item> = {
  store: {
    get(id: string): T | undefined;
    // The latest first.
    of(projectId: string): T[];
    // The latest one of each project.
    list(): T[];
    add(value: T): void;
    remove(id: string): void;
    change(
      id: string,
      from: ProposalState["kind"][],
      value: Partial<Omit<T, "id">>,
    ): boolean;
  };
  isOn: (projectId: string) => boolean;
  // Whether one started without a click.
  isAuto: (value: T) => boolean;
  botOf: (bots: Bot[] | undefined, sourceId: string) => Bot | undefined;
  // Why nothing starts without a bot.
  missing: string;
  // It asks no service.
  mayStart: (projectId: string, last?: T) => boolean;
  // Counts the events.
  isEnough: (project: DuckyProject, last?: T) => Promise<boolean>;
  // Why one that waits goes on waiting.
  holds?: (
    project: DuckyProject,
    catalog: Catalog,
  ) => Promise<string | undefined>;
  // It waits, with its queue.
  create: (projectId: string) => T;
  // Read just before the start, and saved with it.
  begins: (project: DuckyProject) => Promise<Partial<Omit<T, "id">>>;
};

export function createQueue<
  T extends Item & { state: ProposalState<Refused> },
  Refused extends { id: string },
>(
  { directory, services, slots, stores }: Proposing & { slots: Slots },
  engine: ReturnType<typeof createProposals<T, Refused>>,
  queued: Queued<T>,
) {
  const { bots, projects } = stores;
  const { follow, isStarting, requestOf, turn } = engine;
  const { isOn, store } = queued;
  // When the events of each project were last counted.
  const counted = new Map<string, number>();

  const stateOf = (state: ProposalState<Refused>) =>
    ({ state }) as Partial<Omit<T, "id">>;

  // Starts one that waits, once nothing holds it back.
  async function advance(value: T, catalog: Catalog) {
    const { id, projectId, state } = value;
    if (state.kind !== "waiting" || isStarting(id)) return;
    const stop = (reason: string) =>
      store.change(
        id,
        ["waiting"],
        stateOf({ kind: "stopped", at: now(), reason }),
      );
    if (!queued.isAuto(value)) return stop("The start was interrupted.");
    const since = state.queue?.since ?? now();
    const wait = ({ note, ...queue }: Pick<Held, "note"> & Partial<Held>) =>
      store.change(
        id,
        ["waiting"],
        stateOf({ kind: "waiting", note, queue: { since, ...queue } }),
      );
    const known = projects.list().find((p) => p.id === projectId);
    const silent =
      known && slots.away(catalog, runsOn(projects, known).computer);
    if (silent) return wait(silent);
    const project = findLinked(projects, catalog, projectId);
    if ("status" in project)
      return project.status === 404
        ? store.remove(id)
        : wait({ note: project.body.error });
    const paused = pausedReason(project, "code");
    if (paused) return wait({ note: paused });
    const bot = queued.botOf(bots.list(), project.sourceId);
    if (!bot) return stop(queued.missing);
    const heldNow = () =>
      slots.held(catalog, {
        ...{ id, launcher: requestOf(id, projectId, bot), owner: id },
        sourceId: project.sourceId,
        computer: runsOn(projects, project).computer,
      });
    const held = heldNow();
    if (held) return wait(held);
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return wait({ note: "Ducky is restarting for an update." });
    try {
      const reason = await queued.holds?.(project, catalog);
      if (reason) return wait({ note: reason });
      const begins = await queued.begins(project);
      const answer = await engine.start(value, project, catalog, bot, begins, {
        gate: () => (isOn(projectId) ? undefined : "It was turned off."),
        held: heldNow,
      });
      // The owner turned it off during the start. An agent that works goes on.
      if (!isOn(projectId)) {
        if (store.get(id)?.state.kind === "waiting") store.remove(id);
      } else if ("note" in answer) wait(answer);
      else if (answer.status !== 200) {
        const { error } = answer.body as { error: string };
        if (answer.status !== 502) stop(error);
        else {
          const lacks = heldNow();
          wait(lacks?.tool ? lacks : { note: error });
        }
      }
    } catch (error) {
      wait({
        note:
          error instanceof Refusal
            ? error.message
            : "Ducky could not check everything that it needs.",
      });
    } finally {
      release();
    }
  }

  const isDue = (projectId: string) =>
    Date.now() - (counted.get(projectId) ?? 0) >= countedEvery &&
    queued.mayStart(projectId, store.of(projectId)[0]);

  async function count(project: DuckyProject) {
    if (!isDue(project.id)) return;
    counted.set(project.id, Date.now());
    try {
      if (!(await queued.isEnough(project, store.of(project.id)[0]))) return;
    } catch {
      // Nobody knows how many there are, so the next check asks again.
      counted.delete(project.id);
      return;
    }
    // The owner can have turned it off meanwhile.
    if (isOn(project.id)) store.add(queued.create(project.id));
  }

  return {
    async tick() {
      // The last points of the hour are for work that somebody waits for.
      const due =
        services.limits.level() === "reserve"
          ? []
          : projects
              .list()
              .filter(
                (p) => isOn(p.id) && isDue(p.id) && !pausedReason(p, "code"),
              );
      for (const project of due) await turn(project.id, () => count(project));
      const live = store
        .list()
        .filter(({ state }) => ["waiting", "working"].includes(state.kind));
      if (!live.length) return;
      const catalog = await directory();
      // The one that waited the longest first.
      for (const { id, projectId } of live)
        // A click of the owner can take long, and must not hold up the other checks.
        if (!isStarting(id))
          await turn(projectId, async () => {
            // It can have changed since the start of this check.
            const value = store.get(id);
            if (value?.state.kind === "working") await follow(value, catalog);
            else if (value?.state.kind === "waiting")
              await advance(value, catalog);
          });
    },
    // Allows a new count at once.
    forget: (projectId: string) => void counted.delete(projectId),
  };
}
