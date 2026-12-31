import { launchPrompt } from "../../../shared/launch.ts";
import { isOver, needsOwner } from "../../../shared/roadmaps.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../../../shared/schema/launch.ts";
import {
  type ProposedPart,
  type ShownPart,
  type ShownSplit,
  type SplitRequest,
} from "../../../shared/schema/splits.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { afterOf, cleanAlongside, kept } from "../../../shared/splits.ts";
import { isFree, neighbourOf } from "../../lib/splits.ts";
import { ago } from "../data/basics.ts";
import { partOf, splitFor, taskOf } from "../data/splits.ts";
import { pullOf } from "../data/roadmaps.ts";
import { Refusal, type Call, type Route } from "../route.ts";
import { change } from "../state.ts";
import { startAgent } from "./launch.ts";

const changed = "This split changed. Refresh the page.";

// The launch that the form sent, for a task that stays whole.
const launches = new Map<string, ApprovedLaunch>();

const withSplit = (data: Snapshot, next: ShownSplit): Snapshot => ({
  ...data,
  splits: data.splits?.map((s) => (s.id === next.id ? next : s)),
});

const withPart = (
  split: ShownSplit,
  key: string,
  more: Partial<ShownPart>,
): ShownSplit => ({
  ...split,
  parts: split.parts.map((p) =>
    p.key === key ? { ...p, ...more, stateAt: ago(0) } : p,
  ),
});

// The order decides what each one waits for, as on the server.
const withParts = (split: ShownSplit, parts: ShownPart[]): ShownSplit => ({
  ...{ ...split, version: split.version + 1 },
  parts: afterOf(cleanAlongside(parts, split.parts)),
});

const inState = (
  split: ShownSplit,
  state: ShownSplit["state"],
): ShownSplit => ({ ...split, state, version: split.version + 1 });

function launchFor(
  data: Snapshot,
  { projectId }: ShownSplit,
  step: Pick<ShownPart, "botId" | "launchId" | "taskId">,
  profile: LaunchRequest["profile"] = "auto",
): ApprovedLaunch {
  const { id, instructions, settings } = data.bots!.find(
    (b) => b.id === step.botId,
  )!;
  const request: LaunchRequest = {
    ...{ ...settings, projectId, profile, taskId: step.taskId },
    ...{ requestId: step.launchId, bot: { id, instructions } },
    ...{ includeRelated: false, instructions: "" },
  };
  return { ...request, prompt: launchPrompt(request, data) };
}

function startPart(data: Snapshot, split: ShownSplit, part: ShownPart) {
  const task = taskOf(split, part);
  const known = {
    ...data,
    tasks: [task, ...data.tasks.filter((t) => t.id !== task.id)],
  };
  return withSplit(
    startAgent(known, launchFor(known, split, part)),
    withPart(split, part.key, { state: { kind: "working" } }),
  );
}

const endAgent = (data: Snapshot, launchId?: string): Snapshot => ({
  ...data,
  agents: data.agents.map((a) =>
    a.launchId === launchId
      ? { ...a, status: "done", stage: "Done", updatedAt: ago(0) }
      : a,
  ),
});

// Does what the server does every minute.
export function followSplits(data: Snapshot): Snapshot {
  let next = data;
  for (const { id } of data.splits ?? []) {
    const current = () => next.splits!.find((s) => s.id === id)!;
    if (current().state.kind !== "running") continue;
    for (const { key, pull, state, taskId } of current().parts)
      if (
        state.kind === "ready" &&
        !next.prs.some((p) => p.url === pull?.url)
      ) {
        next = withSplit(
          next,
          withPart(current(), key, { state: { kind: "done" } }),
        );
        next = {
          ...next,
          tasks: next.tasks.map((t) =>
            t.id === taskId ? { ...t, completed: true } : t,
          ),
        };
      }
    const { changed: asks, parts } = current();
    const isDone = (key: string) =>
      isOver(parts.find((p) => p.key === key)?.state ?? { kind: "left" });
    if (!next.plans?.paused && !asks)
      for (const { key } of parts) {
        const part = current().parts.find((p) => p.key === key)!;
        if (
          part.state.kind === "waiting" &&
          part.after.every((a) => isDone(a.step))
        )
          next = startPart(next, current(), part);
      }
    if (parts.every((p) => isOver(p.state)))
      next = withSplit(
        next,
        inState(current(), { kind: "over", at: ago(0), how: "done" }),
      );
  }
  return next;
}

// The first sub task that works gets its pull request. Without one, the owner merges. Only
// the demo offers this.
export const advanceSplit = (id: string) =>
  change((data) => {
    const split = data.splits?.find((s) => s.id === id);
    if (!split) return data;
    const working = split.parts.find((p) => p.state.kind === "working");
    if (!working) {
      const url = split.parts.find((p) => p.state.kind === "ready")?.pull?.url;
      return followSplits({
        ...data,
        prs: data.prs.filter((p) => p.url !== url),
      });
    }
    const { repository } = data.projects!.find(
      (p) => p.id === split.projectId,
    )!;
    const number = 60 + split.parts.indexOf(working);
    const url = `https://github.com/${repository}/pull/${number}`;
    const pr = {
      ...pullOf(number, {
        ...{ id: split.taskId, title: working.title, url: "" },
      }),
      ...{ url, taskId: working.taskId, updatedAt: ago(0) },
    };
    return withSplit(
      { ...endAgent(data, working.launchId), prs: [pr, ...data.prs] },
      withPart(split, working.key, {
        ...{ state: { kind: "ready" }, finished: true },
        pull: { number, url },
      }),
    );
  });

// Half of the criteria each, because no Architect reads them here.
function halves({ criteria, title }: ShownSplit): ProposedPart[] {
  const listed = criteria.length
    ? criteria
    : [1, 2].map((n) => ({ n, text: `Point ${n} of the task works.` }));
  const size = Math.ceil(listed.length / 2);
  return [
    [`${title}: the first half`, listed.slice(0, size)] as const,
    [`${title}: the second half`, listed.slice(size)] as const,
  ].map(([name, points]) => ({
    title: name,
    goal: "The product works with this half of the criteria.",
    criteria: points.map(({ n, text }) => ({
      text,
      covers: criteria.length ? [n] : [],
    })),
    notIncluded: [],
  }));
}

// The Architect answers after a moment, unless the owner stopped the split.
function proposeLater(id: string) {
  setTimeout(
    () =>
      change((data) => {
        const split = data.splits?.find((s) => s.id === id);
        if (split?.state.kind !== "splitting") return data;
        return withSplit(endAgent(data, split.propose?.launchId), {
          ...inState(split, { kind: "proposed", at: ago(0) }),
          goal: split.goal ?? `“${split.title}” works as its criteria say.`,
          parts: afterOf(
            split.parts.length
              ? split.parts
              : halves(split).map((p) => partOf(p)),
          ),
        });
      }),
    4000,
  );
}

function toSplitting(data: Snapshot, split: ShownSplit): Snapshot {
  const propose = {
    ...{ ...split.propose!, launchId: crypto.randomUUID() },
    ...{ state: { kind: "working" as const }, since: ago(0) },
  };
  const next = inState(
    { ...split, propose },
    { kind: "splitting", at: ago(0) },
  );
  proposeLater(split.id);
  return withSplit(
    startAgent(data, launchFor(data, next, propose, "task-splitter")),
    next,
  );
}

function begin(
  data: Snapshot,
  { launch }: Extract<SplitRequest, { type: "start" }>,
): Snapshot {
  const task = data.tasks.find((t) => t.id === launch.taskId);
  const project = data.projects!.find((p) => p.id === launch.projectId)!;
  const mate = (kind: "architect" | "assistant") =>
    data.bots!.find(
      (b) => b.sourceId === project.sourceId && b.kind === kind && !b.deleted,
    );
  const [reader, architect] = [mate("assistant"), mate("architect")];
  if (!task || !reader || !architect)
    throw new Refusal(409, "This project has no Assistant or no Architect.");
  const made = splitFor(task, 0, [], {
    projectId: project.id,
    state: { kind: "research", at: ago(0) },
  });
  const split: ShownSplit = {
    ...made,
    build: { ...made.build, launchId: launch.requestId, botId: launch.bot?.id },
    research: {
      ...{ ...made.research!, botId: reader.id },
      state: { kind: "working" },
    },
    propose: { ...made.propose!, botId: architect.id },
  };
  launches.set(split.id, launch);
  setTimeout(
    () =>
      change((old) => {
        const known = old.splits?.find((s) => s.id === split.id);
        if (known?.state.kind !== "research") return old;
        return withSplit(endAgent(old, known.research?.launchId), {
          ...inState(known, { kind: "questions", at: ago(0) }),
          found: {
            findings: "The code has a place for this, and no part of it yet.",
            ...{ vague: [], unknown: [] },
            questions: [
              {
                question: "Who can use it first?",
                choices: ["Everybody", "Only the people who ask for it"],
                recommend: "Everybody",
              },
            ],
          },
        });
      }),
    4000,
  );
  return startAgent(
    { ...data, splits: [...(data.splits ?? []), split] },
    launchFor(data, split, split.research!, "task-researcher"),
  );
}

// The whole task starts as the form would start it.
function startWhole(data: Snapshot, split: ShownSplit): Snapshot {
  const launch = launches.get(split.id) ?? launchFor(data, split, split.build);
  return withSplit(
    startAgent(data, launch),
    inState(split, { kind: "over", at: ago(0), how: "whole" }),
  );
}

const joined = (part: ShownPart, other: ShownPart): ShownPart => ({
  ...part,
  title: `${part.title} + ${other.title}`,
  goal: `${part.goal}\n${other.goal}`,
  criteria: [...part.criteria, ...other.criteria],
  notIncluded: [...part.notIncluded, ...other.notIncluded],
  ...{ design: part.design ?? other.design, alongside: undefined },
});

function handle(data: Snapshot, request: SplitRequest): Snapshot {
  if (request.type === "start") return begin(data, request);
  const split = data.splits?.find((s) => s.id === request.id);
  if (!split) throw new Refusal(404, "This split is not in Ducky any more.");
  if ("version" in request && request.version !== split.version)
    throw new Refusal(409, changed);
  const { parts } = split;
  const at =
    "key" in request ? parts.findIndex((p) => p.key === request.key) : -1;
  const part = parts[at];
  if ("key" in request && (!part || !isFree(part, data)))
    throw new Refusal(409, "This sub task already started, so its text stays.");
  const stuck = () => {
    const found =
      "launchId" in request &&
      parts.find((p) => p.launchId === request.launchId);
    if (!found) throw new Refusal(409, changed);
    return found;
  };
  switch (request.type) {
    case "answer":
      return toSplitting(data, {
        ...split,
        found: { ...split.found!, answers: request.answers },
      });
    case "again":
      return toSplitting(data, { ...split, again: request.text });
    case "goal":
      return withSplit(data, {
        ...withParts(split, parts),
        goal: request.goal,
      });
    case "edit": {
      const { criteria, design, goal, notIncluded, title } = request;
      return withSplit(
        data,
        withParts(
          split,
          parts.with(at, {
            ...{ ...part, criteria, goal, notIncluded, title },
            design: design || undefined,
          }),
        ),
      );
    }
    case "merge":
    case "remove": {
      if (kept(parts).length <= 2)
        throw new Refusal(
          409,
          "A split has at least 2 sub tasks. Choose “Do not split” to start the whole task.",
        );
      if (request.type === "remove")
        return withSplit(data, withParts(split, parts.toSpliced(at, 1)));
      const other = neighbourOf(split, part.key, 1);
      if (!other) throw new Refusal(409, changed);
      return withSplit(
        data,
        withParts(
          split,
          parts
            .with(at, joined(part, other))
            .toSpliced(parts.indexOf(other), 1),
        ),
      );
    }
    case "move": {
      const other = neighbourOf(split, part.key, request.to === "up" ? -1 : 1);
      if (!other || !isFree(other, data)) throw new Refusal(409, changed);
      return withSplit(
        data,
        withParts(
          split,
          parts.with(at, other).with(parts.indexOf(other), part),
        ),
      );
    }
    case "approve":
      return followSplits(
        withSplit(
          data,
          inState(split, {
            ...{ kind: "running", at: ago(0) },
            approved: split.version,
          }),
        ),
      );
    case "whole":
      return startWhole(data, split);
    case "stop":
      return withSplit(
        // The agent of a sub task goes on, as on the server.
        [split.research, split.propose]
          .filter((s) => s?.state.kind === "working")
          .reduce((known, s) => endAgent(known, s?.launchId), data),
        inState(split, { kind: "over", at: ago(0), how: "stopped" }),
      );
    case "goOn":
      return followSplits(
        withSplit(data, inState({ ...split, changed: undefined }, split.state)),
      );
    case "retry": {
      const found = stuck();
      if (!needsOwner(found.state)) throw new Refusal(409, changed);
      return startPart(data, split, {
        ...found,
        launchId: crypto.randomUUID(),
      });
    }
    case "leave": {
      const left = withPart(split, stuck().key, { state: { kind: "left" } });
      return followSplits(withSplit(data, withParts(left, left.parts)));
    }
  }
}

export const splits: Route[] = [
  {
    method: "POST",
    path: "/api/splits",
    answer({ value }: Call<SplitRequest>) {
      change((old) => handle(old, value));
    },
  },
];
