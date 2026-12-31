import {
  counted,
  hasStarted,
  isOver,
  nameOf,
  needsOwner,
  topicOf,
} from "../roadmaps.ts";
import { type AfterPlans, type ShownRoadmap } from "../schema/roadmaps.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import {
  awaitedOn,
  type Between,
  doneOf,
  planLabel,
  roadmapsOf,
  stepAt,
} from "./steps.ts";

// What the page says about the plans of one project beside each other.

const partsOf = (path: string) =>
  path.split("/").filter((part) => part && part !== ".");

const holds = (above: string[], path: string[]) =>
  above.every((part, i) => part === path[i]);

// The paths of `a` that are also in `b`: the same one, or a folder above it on either side.
export function sharedFiles(a: string[], b: string[]) {
  const others = b.map(partsOf);
  return a.filter((path) => {
    const own = partsOf(path);
    return others.some((other) => holds(own, other) || holds(other, own));
  });
}

// One plan of a project, with a version that waits or was refused before the approved one.
export type PlanLine = {
  topic: string;
  name: string;
  plans: ShownRoadmap[];
  needsYou: boolean;
  tone: string;
  // "4 of 9 done", or "3 steps" while nothing can start.
  progress: string;
  label: string;
};

const ranks = ["running", "proposed", "stopped", "refused", "done"];

const rankOf = ({ state }: ShownRoadmap) => ranks.indexOf(state.kind);

const asks = ({ state, steps }: ShownRoadmap) =>
  state.kind === "proposed" ||
  (state.kind === "running" && steps.some((s) => needsOwner(s.state)));

// The plans of a project, the one that needs the owner first. An older one comes before a
// newer one in the same state.
export function planLines(projectId: string, data: Snapshot): PlanLine[] {
  const all = roadmapsOf(projectId, data);
  return [...new Set(all.map(topicOf))]
    .map((topic) => {
      const plans = all.filter((r) => topicOf(r) === topic);
      const [main] = plans.toSorted((a, b) => rankOf(a) - rankOf(b));
      const needsYou = plans.some(asks);
      const { label, tone } = planLabel(main, data);
      const line: PlanLine = {
        ...{ topic, name: nameOf(main), plans, needsYou },
        tone: needsYou ? "waiting" : tone,
        progress: ["proposed", "refused"].includes(main.state.kind)
          ? counted(main.steps.length)
          : doneOf(main),
        label:
          plans[0] !== main && plans[0].state.kind === "proposed"
            ? "New version to approve"
            : needsYou && main.state.kind === "running"
              ? "Needs you"
              : label,
      };
      return { at: main.createdAt, line, rank: needsYou ? -1 : rankOf(main) };
    })
    .sort((a, b) => a.rank - b.rank || a.at.localeCompare(b.at))
    .map(({ line }) => line);
}

const running = (projectId: string, { roadmaps = [] }: Snapshot) =>
  roadmaps.filter(
    (r) => r.projectId === projectId && r.state.kind === "running",
  );

// The steps of other plans that need the owner once this plan stops, or once this step of it
// is left out.
export function losers(
  plan: ShownRoadmap,
  data: Snapshot,
  key?: string,
): Between[] {
  const topic = topicOf(plan);
  // As the plans are after the click.
  const then: Snapshot = {
    ...data,
    roadmaps: data.roadmaps?.map((r) =>
      r.id !== plan.id
        ? r
        : key === undefined
          ? { ...r, state: { kind: "stopped", at: r.createdAt } }
          : {
              ...r,
              steps: r.steps.map((s) =>
                s.key === key && !isOver(s.state)
                  ? { ...s, state: { kind: "left" } }
                  : s,
              ),
            },
    ),
  };
  const isLost = (wait: AfterPlans[number], at: Snapshot) =>
    awaitedOn(wait, plan.projectId, at).kind === "lost";
  return running(plan.projectId, data)
    .filter((r) => topicOf(r) !== topic)
    .flatMap((other) =>
      other.steps
        .filter(
          (s) =>
            !hasStarted(s.state) &&
            !isOver(s.state) &&
            (s.afterPlans ?? []).some(
              (w) => w.plan === topic && !isLost(w, data) && isLost(w, then),
            ),
        )
        .map((step) => ({ plan: other, step })),
    );
}

// The same for the approval of a new version, as the server says it.
export const losersOf = (
  { loses = [], projectId }: ShownRoadmap,
  data: Snapshot,
): Between[] => loses.flatMap((at) => stepAt(at, projectId, data) ?? []);

export type FilesNote = {
  // The other work, with the steps of this plan that may change the same files.
  shared: { title: string; plan?: string; steps: string[] }[];
  // The steps that have no guess.
  notCompared: string[];
  unread: boolean;
};

// Which steps of a proposal may change the same files as other work. It only says it.
export function filesNote(plan: ShownRoadmap, data: Snapshot): FilesNote {
  const own = plan.steps.filter((s) => !hasStarted(s.state));
  const others = running(plan.projectId, data).filter(
    (r) => topicOf(r) !== topicOf(plan),
  );
  const shared = new Map<string, FilesNote["shared"][number]>();
  const add = (id: string, title: string, step: string, plan?: string) => {
    const known = shared.get(id) ?? { title, plan, steps: [] };
    if (!known.steps.includes(step)) known.steps.push(step);
    shared.set(id, known);
  };
  const planOf = (taskId: string) =>
    others.find((r) => r.steps.some((s) => s.taskId === taskId));
  for (const { changedBy = [], files, title } of own) {
    if (!files) continue;
    for (const work of changedBy) {
      const other = planOf(work.taskId);
      add(work.taskId, work.title, title, other && nameOf(other));
    }
    for (const other of others)
      for (const step of other.steps)
        if (
          !hasStarted(step.state) &&
          !isOver(step.state) &&
          step.files &&
          sharedFiles(files, step.files).length
        )
          add(step.taskId, step.title, title, nameOf(other));
  }
  return {
    shared: [...shared.values()],
    notCompared: own.filter((s) => !s.files).map((s) => s.title),
    unread: !!plan.filesUnread,
  };
}
