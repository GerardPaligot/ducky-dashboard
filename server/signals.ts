// The only place where a check of one work is asked for, and where it is told. A signal never
// starts a bot: it asks for a check, which decides with the rules of the check of each minute.
import { type ComputerId, computerOf } from "../shared/places.ts";
import { type Agent } from "../shared/schema/agents.ts";
import { type Context } from "./context.ts";
import { why } from "./refreshes.ts";
import { rootsOf } from "./located.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { waits } from "./sources/cache.ts";
import { type Projects } from "./services.ts";
import { touchNames } from "./touched.ts";
import { type ListedFor } from "./workflows-check.ts";

// "workflow" is also a task without a pull request, with or without a run: the ID of its
// first launch is the ID of its run and of its completion, and names the same lock.
export type Work = { kind: "workflow" | "design" | "plan"; id: string };

export type Seen = {
  type: "seen";
  agentId: string;
  launchId: string;
  work: Work;
  state: "ended" | "failed" | "waits";
  at: string;
};

export type Checked = {
  type: "checked";
  work: Work;
  // What the full list of this check says about the agents that gave a signal.
  agents: { agentId: string; launchId: string; status: Agent["status"] }[];
  at: string;
};

export type Signals = {
  ask(work: Work): void;
  askAt(work: Work, time: number): void;
  listen(hear: (event: Seen | Checked) => void): () => void;
  close(): void;
};

// One project with Git asked about its folders only. A tool always lists all its agents,
// which the limits count.
export const listedIn =
  (
    projects: Projects,
    read: (again: (root: string) => boolean) => Promise<Catalog>,
  ): ListedFor =>
  (projectId) => {
    const project = projects.list().find((p) => p.id === projectId);
    const own = new Set(project && rootsOf(projects, project));
    return read((root) => own.has(root));
  };

const keyOf = ({ kind, id }: Work) => kind + " " + id;

type Asked = {
  // Its check runs, so what comes now needs one more.
  started: boolean;
  again: boolean;
  done: Promise<Catalog | undefined>;
};

type End = { projectId?: string; computer?: ComputerId };

export function createSignals(ducky: Context) {
  const asked = new Map<string, Asked>();
  const timed = new Map<
    string,
    { time: number; timer: NodeJS.Timeout; work: Work }
  >();
  const listeners = new Set<(event: Seen | Checked) => void>();
  // The agents that gave a signal for each work, until its next check.
  const signalled = new Map<string, Map<string, string>>();
  // The ends that the next walk through the queue is about.
  let ends: (End & { catalog?: Catalog })[] = [];
  let walking: Promise<void> | undefined;
  const pending = new Set<Promise<unknown>>();
  let closed = false;

  const tell = (event: Seen | Checked) => {
    for (const hear of listeners) hear(event);
  };

  const checkOf = ({ kind, id }: Work) =>
    (kind === "workflow"
      ? ducky.workflowEngine
      : kind === "design"
        ? ducky.approvalEngine
        : ducky.planner
    ).check(id, ducky.listedFor);

  async function checkNow(work: Work) {
    // Before the check, which can remove the record.
    const projectId = ducky.records.projectOf(work.id);
    const agents = signalled.get(keyOf(work));
    signalled.delete(keyOf(work));
    const catalog = await why.run({ kind: "decision", projectId }, () =>
      waits.run({ patient: true }, () => checkOf(work)),
    );
    if (!catalog || closed) return catalog;
    const project = ducky.projects.list().find((p) => p.id === projectId);
    if (project) ducky.changed(touchNames(project.name, ducky.records));
    tell({
      type: "checked",
      work,
      agents: [...(agents ?? [])].flatMap(([agentId, launchId]) => {
        const status = catalog.agents.find((a) => a.id === agentId)?.status;
        return status ? [{ agentId, launchId, status }] : [];
      }),
      at: new Date().toISOString(),
    });
    return catalog;
  }

  // Resolves when the check of this request, and the one that it gives, are over.
  function request(work: Work): Promise<Catalog | undefined> {
    const key = keyOf(work);
    const known = asked.get(key);
    if (known) {
      if (known.started) known.again = true;
      return known.done;
    }
    const entry = { started: false, again: false } as Asked;
    asked.set(key, entry);
    entry.done = (async () => {
      let catalog: Catalog | undefined;
      // Those that come in the same moment give one check.
      await null;
      do {
        entry.started = true;
        entry.again = false;
        if (closed) break;
        try {
          catalog = (await checkNow(work)) ?? catalog;
        } catch {
          // The check of each minute tries again.
          process.stderr.write("Ducky could not check after a signal.\n");
        }
      } while (entry.again);
      asked.delete(key);
      return catalog;
    })();
    return entry.done;
  }

  // Starts what waited for the place that an end made free, in the order of the queue.
  async function walk() {
    while (ends.length && !closed) {
      const found = ends;
      ends = [];
      let catalog = found.findLast((e) => e.catalog)?.catalog;
      const tried = new Set<string>();
      while (catalog && !ducky.plans.paused() && !closed) {
        const now: Catalog = catalog;
        const row = ducky.slots
          .queued(now)
          .find(
            ({ work, computer, projectId }) =>
              work &&
              !tried.has(keyOf(work)) &&
              found.some(
                (e) => e.computer === computer || e.projectId === projectId,
              ) &&
              ducky.slots.hasPlace(now, computer),
          );
        if (!row?.work) break;
        tried.add(keyOf(row.work));
        catalog = (await request(row.work)) ?? catalog;
      }
    }
  }

  const clear = (key: string) => {
    clearTimeout(timed.get(key)?.timer);
    timed.delete(key);
  };

  const signals = {
    ask(work: Work) {
      if (!closed) void request(work);
    },
    askAt(work: Work, time: number) {
      const key = keyOf(work);
      const known = timed.get(key);
      if (closed || (known && known.time <= time)) return;
      clear(key);
      const timer = setTimeout(
        () => {
          clear(key);
          signals.ask(work);
        },
        Math.max(0, time - Date.now()),
      ).unref();
      timed.set(key, { time, timer, work });
    },
    // Asks for what `askAt` kept until now. The look calls it too, so that the time of the
    // tests counts.
    due() {
      for (const [key, { time, work }] of timed)
        if (time <= Date.now()) {
          clear(key);
          signals.ask(work);
        }
    },
    // The look saw that an agent ended, failed or waits.
    saw(seen: Seen) {
      if (closed) return;
      const key = keyOf(seen.work);
      const agents = signalled.get(key) ?? new Map<string, string>();
      signalled.set(key, agents.set(seen.agentId, seen.launchId));
      tell(seen);
      const end = {
        projectId: ducky.records.projectOf(seen.work.id),
        computer: computerOf(seen.agentId),
      };
      const checked = request(seen.work);
      if (seen.state === "waits") return;
      const walked = checked.then(async (catalog) => {
        ends.push({
          ...end,
          // A work that is gone gave no list.
          catalog:
            catalog ??
            (end.projectId
              ? await why.run(
                  { kind: "decision", projectId: end.projectId },
                  () => ducky.listedFor(end.projectId!),
                )
              : undefined),
        });
        // A walk that is about to finish does not see this end, so another one follows.
        while (ends.length && !closed) {
          walking ??= walk().finally(() => (walking = undefined));
          await walking;
        }
      });
      pending.add(walked);
      walked
        .catch(() =>
          process.stderr.write("Ducky could not look at the queue.\n"),
        )
        .finally(() => pending.delete(walked));
    },
    listen(hear: (event: Seen | Checked) => void) {
      listeners.add(hear);
      return () => void listeners.delete(hear);
    },
    // Until nothing that was asked for runs.
    async settled() {
      while (asked.size || pending.size)
        await Promise.allSettled([
          ...[...asked.values()].map((a) => a.done),
          ...pending,
        ]);
    },
    close() {
      closed = true;
      for (const key of [...timed.keys()]) clear(key);
      listeners.clear();
    },
  };
  return signals satisfies Signals;
}
