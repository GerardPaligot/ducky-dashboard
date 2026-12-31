import { isOver, needsOwner } from "./roadmaps.ts";
import { instructionLimit } from "./schema/launch.ts";
import { type StepState } from "./schema/roadmaps.ts";
import {
  goalLimit,
  partLimits,
  type Part,
  type ProposedPart,
  type ShownPart,
  type ShownSplit,
  type Split,
} from "./schema/splits.ts";
import { type Written } from "./schema/written.ts";

export const splitItem = (id: string) => "Split:" + id;

// The parts that somebody does. The owner can leave one out.
type Leavable = { state?: StepState };

export const kept = <T extends Leavable>(parts: T[]) =>
  parts.filter((p) => p.state?.kind !== "left");

// Two at most work at the same time.
function groupsOf<T extends Leavable & { alongside?: string }>(parts: T[]) {
  const groups: T[][] = [];
  for (const part of kept(parts)) {
    const last = groups.at(-1);
    if (part.alongside && last?.length === 1) last.push(part);
    else groups.push([part]);
  }
  return groups;
}

// What each part waits for now: the merge of all those just before it.
export function afterOf<T extends Pick<Part, "after" | "alongside" | "key">>(
  parts: (T & Leavable)[],
) {
  const groups = groupsOf(parts);
  return parts.map((part) => {
    const at = groups.findIndex((g) => g.includes(part));
    const after = (at > 0 ? groups[at - 1] : []).map(({ key }) => ({
      ...{ step: key, until: "merged" as const },
    }));
    return { ...part, after };
  });
}

// The Architect said it about two neighbours, so it is not true of any other two. `before`
// are the parts as they were.
export function cleanAlongside<
  T extends Pick<Part, "alongside" | "key"> & Leavable,
>(parts: T[], before: Pick<Part, "key">[] = parts): T[] {
  const cleaned: T[] = [];
  for (const part of parts) {
    const others = kept(cleaned);
    const neighbour = others.at(-1);
    const old = before[before.findIndex((p) => p.key === part.key) - 1];
    const stays =
      !part.alongside ||
      part.state?.kind === "left" ||
      (!!neighbour &&
        neighbour.key === old?.key &&
        groupsOf(cleaned).at(-1)?.length === 1);
    cleaned.push(stays ? part : { ...part, alongside: undefined });
  }
  return cleaned;
}

// The neighbour that a part changes places with, or is joined with.
export function neighbourOf<T extends { key: string } & Leavable>(
  { parts }: { parts: T[] },
  key: string,
  by: 1 | -1,
): T | undefined {
  const list = kept(parts);
  const at = list.findIndex((p) => p.key === key);
  return at < 0 ? undefined : list[at + by];
}

type Joinable = Pick<
  Part,
  "alongside" | "criteria" | "design" | "goal" | "notIncluded" | "title"
>;

// Two parts as one, in the place of the first.
export const joined = <T extends Joinable>(part: T, other: T): T => ({
  ...part,
  title: `${part.title} + ${other.title}`,
  goal: `${part.goal}\n${other.goal}`,
  criteria: [...part.criteria, ...other.criteria],
  notIncluded: [...new Set([...part.notIncluded, ...other.notIncluded])],
  ...{ design: part.design ?? other.design, alongside: undefined },
});

type Covering = Pick<ProposedPart, "criteria"> & Leavable;

// The criteria that nobody will do.
export function uncovered<C extends { n: number }>({
  criteria,
  parts,
}: {
  criteria: C[];
  parts: Covering[];
}): C[] {
  const done = new Set(
    kept(parts).flatMap((p) => p.criteria.flatMap((c) => c.covers)),
  );
  return criteria.filter(({ n }) => !done.has(n));
}

const listOf = (title: string, points: string[]) =>
  points.length ? [title, ...points.map((p) => "- " + p), ""] : [];

type Texts = Pick<ProposedPart, "criteria" | "goal" | "notIncluded" | "title"> &
  Leavable;

// The whole text of a part, for every agent that works on it.
export function textOf<T extends Texts>(
  { goal = "", parts, title }: { goal?: string; parts: T[]; title: string },
  part: T,
) {
  return [
    ...[part.goal, ""],
    ...listOf(
      "Success criteria:",
      part.criteria.map((c) => c.text),
    ),
    ...listOf("Not included:", part.notIncluded),
    ...[`The whole task: ${title}`, goal, ""],
    ...listOf(
      "The other parts of it, which other agents do:",
      kept(parts)
        .filter((p) => p !== part)
        .map((p) => `${p.title}: ${p.goal}`),
    ),
    "This is one part of a bigger task. Do only this part. Never close or complete the whole task. The product must work after this merge.",
  ].join("\n");
}

export const workOf = (
  split: Pick<Split, "goal" | "parts" | "projectId" | "taskId" | "title">,
  part: Part,
  sourceId: string,
): Written => ({
  ...{ id: part.taskId, projectId: split.projectId, sourceId },
  ...{ parent: split.taskId, createdAt: part.since },
  ...{ title: part.title, text: textOf(split, part) },
});

// How many characters each text has too many.
export const tooLong = <T extends Texts>(
  split: { goal?: string; parts: T[]; title: string },
  part: T,
) => Math.max(0, textOf(split, part).length - instructionLimit.project);

export const longPart = (title: string, excess: number) =>
  `The text for the agents of “${title}” is ${excess} characters too long. It also has the goals of the whole task and of the other sub tasks. Take out ${excess} characters.`;

// Everything wrong with a proposal, so that the Architect can solve it at once.
export function problemsOf(
  split: Pick<Split, "criteria" | "title">,
  { goal, parts }: { goal?: string; parts: (ProposedPart & Leavable)[] },
  // The owner saw them.
  { forgotten = true }: { forgotten?: boolean } = {},
): string[] {
  const problems: string[] = [];
  const { least, most } = partLimits;
  const count = kept(parts).length;
  if (count < least || count > most)
    problems.push(
      `A split has ${least} to ${most} sub tasks. This one has ${count}.`,
    );
  if (!goal)
    problems.push(
      `The goal of the whole task is missing. Say in 1 to ${goalLimit} characters what must be true once the whole task is done.`,
    );
  const known = new Set(split.criteria.map((c) => c.n));
  for (const { criteria, title } of parts) {
    const wrong = [
      ...new Set(
        criteria.flatMap((c) => c.covers).filter((n) => !known.has(n)),
      ),
    ];
    if (wrong.length)
      problems.push(
        `“${title}” names criteria that the task does not have: ${wrong.join(", ")}.`,
      );
  }
  if (forgotten)
    for (const { n, text } of uncovered({ criteria: split.criteria, parts }))
      problems.push(`No sub task has criterion ${n}: ${text}`);
  const cleaned = cleanAlongside(
    parts.map((p, i) => ({ ...p, key: String(i) })),
  );
  cleaned.forEach(({ alongside }, i) => {
    if (parts[i].alongside && !alongside)
      problems.push(
        i
          ? `“${parts[i].title}” cannot run beside the one before it, because two at most work at the same time.`
          : `“${parts[i].title}” is the first one, so it cannot run beside the one before it.`,
      );
  });
  const texts = { title: split.title, goal, parts };
  for (const part of kept(parts)) {
    const excess = tooLong(texts, part);
    if (excess) problems.push(longPart(part.title, excess));
  }
  return problems;
}

type Running = {
  taskId: string;
  state: Pick<Split["state"], "kind">;
  parts: Pick<Part, "alongside" | "state" | "taskId">[];
};

// The only place that says which tasks have a sub task that is not over.
export const openSplitTasks = (splits: Running[]) =>
  splits
    .filter(
      ({ parts, state }) =>
        state.kind === "running" && parts.some((p) => !isOver(p.state)),
    )
    .map((s) => s.taskId);

// The task that counts as open for this one. The parts that follow each other are one task,
// and one that runs beside another is one more.
export function openTaskOf(
  taskId: string,
  splits: Pick<Running, "parts" | "taskId">[],
) {
  const split = splits.find((s) => s.parts.some((p) => p.taskId === taskId));
  const part = split?.parts.find((p) => p.taskId === taskId);
  return split && part && !part.alongside ? split.taskId : taskId;
}

// For "2 of 4 done".
export const doneOf = ({ parts }: { parts: Pick<Part, "state">[] }) => ({
  done: parts.filter((p) => p.state.kind === "done").length,
  all: kept(parts).length,
});

export const progressOf = (split: { parts: Pick<Part, "state">[] }) => {
  const { all, done } = doneOf(split);
  return `${done} of ${all} done`;
};

// Why a split needs the owner now, the most important first. `key` changes when it needs them
// for something else, and `told` when something else already said it.
export function splitNeeds({ build, changed, parts, state }: ShownSplit) {
  const said = (label: string, key: string, reason?: string, told?: true) => ({
    ...{ label, key, reason, told },
  });
  const about = ({ launchId, state }: ShownPart | ShownSplit["build"]) =>
    needsOwner(state) && "reason" in state
      ? [
          said(
            "Needs you",
            `${launchId} ${state.kind}`,
            state.reason,
            "told" in state ? state.told : undefined,
          ),
        ]
      : [];
  switch (state.kind) {
    case "questions":
      return [said("Questions about the task", "questions " + state.at)];
    case "proposed":
      return [said("Split to approve", "proposed " + state.at)];
    case "failed":
      return [said("Needs you", "failed " + state.at, state.reason)];
    case "whole":
      return about(build);
    case "running":
      return [
        ...(changed
          ? [
              said(
                "The task changed",
                "changed " + changed,
                "Look at it before the next sub task starts.",
              ),
            ]
          : []),
        ...parts.flatMap(about),
      ];
    default:
      return [];
  }
}

export const isOpenSplit = ({ state }: { state: { kind: string } }) =>
  state.kind !== "over";

// Those that take their task, so that nobody else starts on it.
export const takingSplits = <T extends { state: { kind: string } }>(
  splits: T[] = [],
) => splits.filter((s) => isOpenSplit(s) && s.state.kind !== "ending");

// After another agent takes the place of the one with this launch.
export const replacedStart = (
  { earlier = [] }: Pick<Split, "earlier">,
  launchId: string,
) => [...earlier, launchId];

// The card of the task says what the two agents that prepare a split did.
export const splitSpeaksFor = (
  { launchId, status }: { launchId?: string; status: string },
  splits: Pick<ShownSplit, "earlier" | "propose" | "research">[] = [],
) =>
  status !== "waiting" &&
  !!launchId &&
  splits.some(({ earlier = [], propose, research }) =>
    [...earlier, propose?.launchId, research?.launchId].includes(launchId),
  );

// The steps that can start now. In every other state, the split waits for the owner or is over.
export function startsOf<S>({
  build,
  parts,
  propose,
  research,
  state,
}: {
  build: S;
  parts: S[];
  propose?: S;
  research?: S;
  state: Pick<Split["state"], "kind">;
}): S[] {
  const due: { [K in Split["state"]["kind"]]?: (S | undefined)[] } = {
    ...{ research: [research], splitting: [propose] },
    ...{ whole: [build], running: parts },
  };
  return (due[state.kind] ?? []).filter((step) => step !== undefined);
}

// The split that decides about a task now.
export const splitOf = <T extends Pick<ShownSplit, "state" | "taskId">>(
  taskId: string | undefined,
  splits: T[] = [],
) => splits.findLast((s) => s.taskId === taskId && isOpenSplit(s));

// The sub task that this task is, with its split.
export function partOfTask<S extends { parts: Pick<ShownPart, "taskId">[] }>(
  taskId: string | undefined,
  splits: S[] = [],
): { split: S; part: S["parts"][number] } | undefined {
  for (const split of splits) {
    const part = split.parts.find((p) => p.taskId === taskId);
    if (part) return { split, part };
  }
}
