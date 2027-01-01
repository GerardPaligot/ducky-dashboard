// The check of the workflows. The one of each minute goes through all of them. The one of a
// signal does the same for one work, with the same rules under the same lock.
import { completionState } from "../shared/completions.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { type Agents } from "./agents.ts";
import { type createCompletions } from "./completions.ts";
import { undecided as openDesigns } from "./decisions.ts";
import { type Catalog, type Directory } from "./orchestrators/index.ts";
import { type Stores } from "./storage/index.ts";
import { type createLate } from "./late.ts";
import { type createTalking } from "./talking.ts";
import { type createQuestions } from "./workflows-questions.ts";
import { type createReviews } from "./workflows-reviews.ts";
import { type Starts } from "./workflows-starts.ts";
import { type createWatch } from "./workflows-watch.ts";
import { type createHere } from "./workflows-here.ts";
import { alone } from "./worktrees.ts";

// The agents of every project, and what Git says now about the folders of this one.
export type ListedFor = (projectId: string) => Promise<Catalog>;

// One call takes one step of the end of a task, so a check takes the ones that follow.
const mostSteps = 5;

type Questions = ReturnType<typeof createQuestions>;
type Reviewing = ReturnType<typeof createReviews>;

export function createCheck(
  stores: Stores,
  parts: {
    linkedAgents: Agents["linkedAgents"];
    projectSnapshot: (
      project: DuckyProject,
      catalog: Catalog,
    ) => Promise<Snapshot>;
    catalogAndAgents: Starts["catalogAndAgents"];
    offAt: Starts["offAt"];
    ending: ReturnType<typeof createCompletions>;
    talking: ReturnType<typeof createTalking>;
    lookingHere: ReturnType<typeof createHere>["lookingHere"];
    woken: ReturnType<typeof createWatch>["woken"];
    retire: ReturnType<typeof createWatch>["retire"];
    advanceDesign: Questions["advanceDesign"];
    mayAsk: Questions["mayAsk"];
    noteWaiting: Questions["noteWaiting"];
    followReviewers: Reviewing["followReviewers"];
    goingOn: Reviewing["goingOn"];
    isPaused: (run: Run) => boolean;
    // Sends the work back when the owner does not answer.
    follow: ReturnType<typeof createLate>["follow"];
    advance: (run: Run, catalog: Catalog, soon?: true) => Promise<void>;
  },
) {
  const { completions, designs, projects, workflows } = stores;
  const { ending, talking, goingOn, linkedAgents } = parts;
  // When the list was asked for that the last check of each work used.
  const used = new Map<string, number>();
  const isStale = (id: string, { at }: Catalog) => (used.get(id) ?? 0) > at;
  const locked = (id: string, catalog: Catalog, work: () => Promise<unknown>) =>
    alone("workflow " + id, async () => {
      if (isStale(id, catalog)) return;
      used.set(id, catalog.at);
      await work();
    });
  const unread = () =>
    process.stderr.write("Ducky could not check a result.\n");

  async function checkDesign(id: string, catalog: Catalog) {
    const design = designs.get(id);
    if (design) await parts.advanceDesign(design, catalog);
  }

  async function checkRun(
    id: string,
    catalog: Catalog,
    awake: Set<string>,
    // To look at a finished workflow. Only the check of each minute does it.
    lookHere?: ReturnType<typeof parts.lookingHere>,
  ) {
    const run = workflows.run(id);
    if (!run) return;
    if (goingOn(run).length) await parts.followReviewers(run, catalog);
    // Its agent found nothing to change, or waits for the owner.
    if (run.dismissed || ending.holds(id, catalog) || parts.isPaused(run))
      return;
    await talking
      .first(...([run, parts.offAt("final"), catalog, Date.now()] as const))
      .catch(() => {});
    const moved =
      lookHere && (await parts.follow(run, lookHere).catch(() => {}));
    const now = workflows.run(id)!;
    if (now.state.kind === "waiting" || awake.has(id) || moved)
      await parts.advance(now, catalog, lookHere ? undefined : true);
    else if (lookHere) await parts.retire(now, lookHere).catch(() => {});
  }

  async function tick(listed: Directory) {
    const list = workflows
      .runs()
      .filter((run) => !run.dismissed || goingOn(run).length);
    const ends = ending.open();
    await Promise.all(
      ends.rest.map(({ id }) =>
        alone("workflow " + id, () => ending.look(id)).catch(unread),
      ),
    );
    const open = openDesigns(stores).filter(parts.mayAsk);
    if (
      !list.length &&
      !open.length &&
      !ends.moves.length &&
      !talking.hasUnsettled()
    )
      return;
    // Also confirms the launches whose agent a tool lists late.
    const { catalog } = await parts.catalogAndAgents(listed);
    const lookHere = parts.lookingHere();
    const awake = await parts.woken(list, lookHere);
    await Promise.all([
      ...open.map(({ build, id }) =>
        locked(build.requestId, catalog, () => checkDesign(id, catalog)),
      ),
      ...list.map(({ id }) =>
        locked(id, catalog, () => checkRun(id, catalog, awake, lookHere)),
      ),
    ]);
    await Promise.all(
      ends.moves.map(({ id }) =>
        locked(id, catalog, () =>
          ending.advance(id, catalog, Date.now()),
        ).catch(unread),
      ),
    );
    parts.noteWaiting(catalog);
    // Last, because a step still needs to know how the turn of its message ended.
    await talking.settle(catalog);
  }

  const projectOf = (id: string) =>
    workflows.run(id)?.projectId ??
    completions.get(id)?.projectId ??
    openDesigns(stores).find((d) => d.build.requestId === id)?.projectId;

  // One step at a time of the end of this task. The closing stays with the check of each
  // minute.
  async function moveEnd(
    id: string,
    catalog: Catalog,
    read: () => Promise<Snapshot>,
  ) {
    for (let step = 0; step < mostSteps; step++) {
      const value = completions.get(id);
      if (!value || !ending.open().moves.some((c) => c.id === id)) return;
      const { kind } = completionState(value);
      if (["complete", "closing", "approved"].includes(kind)) return;
      await ending.advance(id, catalog, Date.now(), read);
      if (completions.get(id)?.events.length === value.events.length) return;
    }
  }

  // Only this work. Never call it from inside a check, which holds the same lock.
  const check = (id: string, listedFor: ListedFor) =>
    alone("workflow " + id, async () => {
      const projectId = projectOf(id);
      const project = projects.list().find((p) => p.id === projectId);
      if (!project) return;
      // First, because `open` leaves out a launch that the last list showed at work.
      const catalog = await listedFor(project.id);
      used.set(id, catalog.at);
      await linkedAgents(catalog);
      const read = () => parts.projectSnapshot(project, catalog);
      if (ending.open().rest.some((c) => c.id === id))
        await ending.look(id, read).catch(unread);
      for (const design of openDesigns(stores).filter(parts.mayAsk))
        if (design.build.requestId === id)
          await checkDesign(design.id, catalog);
      await checkRun(id, catalog, new Set());
      await moveEnd(id, catalog, read).catch(unread);
      parts.noteWaiting(catalog);
      return catalog;
    });

  return { tick, check };
}
