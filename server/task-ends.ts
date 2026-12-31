import { randomUUID } from "node:crypto";
import { pausedNote } from "../shared/plans.ts";
import {
  taskEndRequest,
  type TaskEnd,
  type TaskEndState,
} from "../shared/schema/task-ends.ts";
import { pausedReason } from "../shared/services.ts";
import { tasksIn, tasksOf } from "../services/index.ts";
import { createBusy } from "./completions-busy.ts";
import { type Directory } from "./orchestrators/index.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Services } from "./services.ts";
import { OwnedFailure, stopOwned } from "./sources/owner-command.ts";
import { type Stores } from "./storage/index.ts";
import { noteEnd } from "./task-ends-note.ts";

// Marks a task as done with the command of the owner, once for each end of its work. The
// command can have worked although nobody heard its answer, so Ducky never repeats it alone.

const lookFirst = "Look at the task first.";
const doubtful = "Ducky does not know if it worked. " + lookFirst;
const stoppedMeanwhile = "Ducky stopped while the command ran. " + lookFirst;

const changed = () => refuse(409, "This changed. Refresh the page.");

const now = () => new Date().toISOString();

export function createTaskEnds({
  directory,
  moved,
  readProject,
  services,
  stores,
}: {
  directory: Directory;
  // An end changed after the answer to a click.
  moved: () => void;
  readProject: Parameters<typeof createBusy>[0]["readProject"];
  services: Services;
  stores: Stores;
}) {
  const { plans, projects, taskCommands, taskEnds } = stores;
  const { whyBusy } = createBusy({ readProject, services, stores });
  let isClosed = false;
  let timer: NodeJS.Timeout | undefined;

  // Nobody knows how much of a command ran before Ducky stopped.
  for (const end of taskEnds.inState("running"))
    taskEnds.change(end, {
      state: { kind: "unknown", at: now(), reason: stoppedMeanwhile },
    });

  function move(
    seen: TaskEnd,
    state: TaskEndState,
    more: Partial<Pick<TaskEnd, "revision" | "tries" | "url">> = {},
  ) {
    const done = !isClosed && taskEnds.change(seen, { ...more, state });
    if (done) moved();
    return done;
  }
  function wait(seen: TaskEnd, note: string) {
    if (seen.state.kind === "wanted" && seen.state.note !== note)
      move(seen, { kind: "wanted", note });
  }

  // The project, or why nothing can start for this end now.
  function placeOf({ projectId, taskId }: TaskEnd) {
    const project = projects.list().find((p) => p.id === projectId);
    const task = { id: taskId, title: "", url: "", projects: [] };
    if (!project || !tasksOf(taskId).holds(task, project))
      return "The project does not use this list any more.";
    return (
      pausedReason(project, "tasks") ??
      (plans.paused() ? pausedNote : { project })
    );
  }
  // What a good list says of the task, when that ends it.
  async function overIn({
    taskId,
  }: TaskEnd): Promise<TaskEndState | undefined> {
    const found = await services.readTaskState(taskId, true);
    if (!found) return { kind: "gone", at: now() };
    return found.state === "complete"
      ? { kind: "done", at: now(), by: "list" }
      : undefined;
  }

  async function start(end: TaskEnd, shared: Directory) {
    const { id, taskId, tries } = end;
    const place = placeOf(end);
    if (typeof place === "string") return wait(end, place);
    // Two ends of one task never start its command twice.
    if (taskEnds.shown().some((e) => e.taskId === taskId && isBefore(e, end)))
      return wait(end, "An earlier Mark as done of this task is not over.");
    const { project } = place;
    const busy = await whyBusy(end, project, await shared());
    if (busy) return wait(end, busy.hold.note);
    let over: TaskEndState | undefined;
    try {
      over = await overIn(end);
    } catch {
      return wait(end, "Ducky could not read all of your list.");
    }
    if (over) return move(end, over);
    const url = services
      .lastListed(project.tasks, project.repository, [])
      .tasks.find((t) => t.id === taskId)?.url;
    const more = url ? { url } : {};
    if (!services.canMark(taskId))
      return move(end, { kind: "yours", at: now() }, more);
    // Another agent can have started since the answer that this pass shares.
    const late = await whyBusy(end, project, await directory());
    if (late) return wait(end, late.hold.note);
    const release = services.updates ? services.updates.hold() : () => {};
    if (!release) return wait(end, "Ducky is restarting for an update.");
    try {
      // What the owner did meanwhile counts, and nothing waits before the start.
      if (isClosed || typeof placeOf(end) === "string") return;
      const { revision } = taskCommands.get(project.tasks.id!) ?? {};
      const at = now();
      const next = { ...more, tries: tries + 1, revision };
      if (!move(end, { kind: "running", at }, next)) return;
      const state = await services.markTask(taskId).then(
        (): TaskEndState => ({ kind: "done", at: now(), by: "ducky" }),
        (error: unknown): TaskEndState =>
          error instanceof OwnedFailure && error.kind === "failed"
            ? { kind: "failed", at: now(), reason: error.reason }
            : { kind: "unknown", at: now(), reason: doubtful },
      );
      const running = isClosed ? undefined : taskEnds.get(id);
      if (running) move(running, state);
    } finally {
      release();
    }
  }
  const isBefore = (a: Pick<TaskEnd, "id">, { id }: TaskEnd) => {
    const order = taskEnds.shown().map((e) => e.id);
    return order.indexOf(a.id) < order.indexOf(id);
  };

  // They wait for the owner, except when the list itself says that it is over.
  async function settle(end: TaskEnd) {
    if (typeof placeOf(end) === "string") return;
    const over = await overIn(end).catch(() => undefined);
    if (over) move(end, over);
  }

  async function pass() {
    for (const end of taskEnds.inState("failed", "unknown", "yours"))
      if (!isClosed) await settle(end);
    // Many can wait for long, so they share one answer of the agent tools.
    let answer: ReturnType<Directory> | undefined;
    const shared = () => (answer ??= directory());
    // One after the other, and a failure of Ducky itself is tried again a minute later.
    for (const end of taskEnds.inState("wanted"))
      if (!isClosed) await start(end, shared).catch(() => {});
  }
  // One pass at a time. Those who ask during one share the next.
  let last: Promise<void> = Promise.resolve();
  let queued: Promise<void> | undefined;
  function look() {
    queued ??= last.then(() => {
      queued = undefined;
      return isClosed ? undefined : (last = pass().catch(() => {}));
    });
    return queued;
  }

  const want = (end: Parameters<typeof noteEnd>[1]) => {
    const added = noteEnd(stores, end);
    if (added) void look();
    return added;
  };

  async function mark(projectId: string, taskId: string): Promise<Answer> {
    const project = projects.list().find((p) => p.id === projectId);
    if (
      !project ||
      !tasksIn(project.tasks).commands ||
      tasksOf(taskId).tracker !== project.tasks.tracker
    )
      return changed();
    const task = await services.readTaskState(taskId).catch(() => null);
    if (task === null)
      return refuse(
        502,
        "Ducky could not read all of your list. Try again later.",
      );
    if (!task) return refuse(409, "This task is not in your list any more.");
    if (taskEnds.shown().some((e) => e.taskId === taskId)) return changed();
    const { title } = task;
    return want({ id: randomUUID(), projectId, taskId, title })
      ? ok({})
      : changed();
  }

  return {
    want,
    look,
    async answer(value: unknown): Promise<Answer> {
      const { data } = taskEndRequest.safeParse(value);
      if (!data) return refuse(400, "Choose a task.");
      if (data.type === "mark") return mark(data.projectId, data.taskId);
      const end = taskEnds.get(data.id);
      if (!end || end.tries !== data.tries) return changed();
      const { kind } = end.state;
      const isOpen = kind === "failed" || kind === "unknown";
      if (data.type === "try") {
        if (!isOpen || !move(end, { kind: "wanted" })) return changed();
        void look();
        return ok({});
      }
      if (!isOpen && kind !== "yours") return changed();
      if (!move(end, { kind: "done", at: now(), by: "you" })) return changed();
      return ok({});
    },
    // What another part of Ducky noted waits a minute at most.
    follow() {
      timer ??= setInterval(() => void look(), 60_000);
    },
    close() {
      isClosed = true;
      clearInterval(timer);
      stopOwned();
    },
  };
}
