import { askedAt, askingBlock } from "../blocked.ts";
import { activityLabels, prNeeds, quietDays } from "../attention.ts";
import { healthOf, redOf } from "../health.ts";
import { questionAt } from "../designs.ts";
import { pullsProblem, repositoryOf, taskPRs } from "../links.ts";
import { hasCode } from "../tasks.ts";
import { type LinkedProject } from "../schema/projects.ts";
import { type PR } from "../schema/pulls.ts";
import { type ServiceStatus } from "../schema/services.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { finalAnswer } from "../workflows-runs.ts";
import { askedByDesigner } from "./blocked.ts";
import { projectView } from "./held.ts";
import { fullName, projectCards } from "./projects.ts";
import {
  findingOf,
  fixOf,
  key,
  prEntry,
  queue,
  unhandledLabel,
  type QueueItem,
} from "./work.ts";

// What the panel shows of one project, or of several that have the same items.
export interface NeedsGroup {
  projects: { id: string; name: string }[];
  items: QueueItem[];
  // Every item of the project, as on its page. More than `items` when another group has some.
  count: number;
}

// Most items of a group that the panel shows.
export const groupLimit = 5;

// Whether something of this service can be missing. A list with its limit is all that Ducky
// ever reads.
export const hasProblem = ({ limited, pausedAt, problem }: ServiceStatus) =>
  !!problem && !limited && !pausedAt;

// A source of the project does not answer, so something can be missing.
export function isUnsure(project: LinkedProject, data: Snapshot) {
  const { outage, repository, services, uses = [] } = project;
  const held = data.held?.find((h) => h.projectId === project.id);
  const health = healthOf(repository, data);
  return (
    !data.held ||
    // Without an entry there, nothing of it is at work, which is no doubt.
    !!held?.unread ||
    !!outage ||
    uses.some(hasProblem) ||
    (hasCode(project) &&
      !services.code.pausedAt &&
      // One notice about the pull requests replaces the one about the checks.
      (health
        ? !!health.late
        : !!(data.errors.health ?? pullsProblem(data.errors))))
  );
}

// Its agent ended without doing what it was asked for.
const isLeft = (pr: PR, data: Snapshot) =>
  findingOf(pr, data)?.sent?.state === "nothing" ||
  fixOf(pr, data)?.state === "remain";

// Everything that needs the owner, by project. An item of several projects is only in the
// group that names them.
export function needs(data: Snapshot) {
  const cards = projectCards(data).filter((c) => c.hasPage);
  const isStarred = ({ id }: { id: string }) => !!data.starred?.includes(id);
  const projects = [
    ...cards.filter(isStarred),
    ...cards
      .filter((c) => !isStarred(c))
      .sort((a, b) => a.name.localeCompare(b.name)),
  ].map((card) => ({
    ...{ id: card.id, name: fullName(card) },
    items: queue(projectView(card.id, data), data),
  }));
  const holders = (item: QueueItem) =>
    projects.filter((p) =>
      p.items.some((i) => key(i.entry) === key(item.entry)),
    );
  const groups = new Map<string, NeedsGroup>();
  for (const { items } of projects)
    for (const item of items) {
      const own = holders(item);
      const id = own.map((p) => p.id).join(" ");
      const group = groups.get(id) ?? {
        projects: own.map(({ id, name }) => ({ id, name })),
        items: [],
        count: own.length === 1 ? own[0].items.length : 0,
      };
      groups.set(id, group);
      if (group.items.some((i) => key(i.entry) === key(item.entry))) continue;
      group.items.push(item);
      if (own.length > 1) group.count++;
    }

  // Those of one project, then what it shares with others.
  const place = ({ projects: [first] }: NeedsGroup) =>
    projects.findIndex((p) => p.id === first.id);
  const sorted = [...groups.values()].sort(
    (a, b) => place(a) - place(b) || a.projects.length - b.projects.length,
  );

  // The page of a project decides about each pull request that it has, also when it needs
  // nothing there.
  const holds = new Set(data.held?.map((h) => h.projectId));
  const isHeld = (pr: PR) =>
    !!data.held?.some(({ prs }) => prs.includes(pr.url)) ||
    // A project that has nothing at work says its pull requests on its page.
    !!data.projects?.some(
      (p) =>
        p.repository.toLowerCase() === repositoryOf(pr.url) && !holds.has(p.id),
    );
  const known = new Set([
    ...projects.flatMap(({ items }) => items.map((i) => key(i.entry))),
    ...data.prs.filter(isHeld).map((pr) => key(prEntry(pr))),
  ]);
  // A project can have the pull request and not its task, and then says it itself.
  const isSaid = ({ entry }: QueueItem) =>
    known.has(key(entry)) ||
    (entry.kind === "Task" &&
      taskPRs(entry.value.id, data)
        .filter((pr) => isLeft(pr, data))
        .every(isHeld));
  const rest = queue(data).filter((item) => !isSaid(item));
  // Its agent stands still until the owner allows it to go on.
  const isWaiting = ({ entry }: QueueItem) =>
    entry.kind === "Agent" && entry.value.status === "waiting";
  const waiting = rest.filter(isWaiting);
  const shown = [...sorted.flatMap(({ items }) => items), ...waiting];
  const linked = data.projects ?? [];
  return {
    groups: sorted,
    waiting,
    // Without a project, and not in the number of the panel.
    outside: rest.filter((item) => !isWaiting(item)),
    count: shown.length,
    keys: shown.map(({ entry }) => key(entry)),
    // What the owner acted on, which can come back after a failure.
    clicked: (data.clicks ?? []).flatMap(({ on }) => on),
    // The projects that can miss something.
    unsure: projects
      .filter(({ id }) => {
        const project = linked.find((p) => p.id === id);
        return !project || isUnsure(project, data);
      })
      .map(({ id, name }) => ({ id, name })),
  };
}

export type Needs = ReturnType<typeof needs>;

// Since when an item waits for the owner, if Ducky knows.
export function waitsSince({ entry, reason }: QueueItem, data: Snapshot) {
  const { activity = [], agents, times } = data;
  const item = key(entry);
  // The agent of a pull request ended without doing what it was asked for.
  const leftAt = (pr: PR) => {
    const { sent } = findingOf(pr, data) ?? {};
    const by = sent?.state === "nothing" ? sent : fixOf(pr, data);
    return agents.find((a) => a.id === by?.agentId)?.updatedAt;
  };
  switch (entry.kind) {
    case "Agent":
      return entry.value.updatedAt;
    case "Branch":
      return redOf(entry.value)?.since.at;
    case "Task":
      return oldest(taskPRs(entry.value.id, data).map(leftAt));
    case "PR": {
      const pr = entry.value;
      const needs = prNeeds(pr).filter((need) =>
        reason.includes(activityLabels[need]),
      );
      return oldest([
        ...needs.map(
          (need) =>
            activity.find((a) => a.kind === need && a.item === item)?.at,
        ),
        reason.includes(unhandledLabel) ? leftAt(pr) : undefined,
        quietDays(pr) === undefined ? undefined : pr.updatedAt,
      ]);
    }
    case "Roadmap":
      if (entry.value.state.kind === "proposed") return entry.value.createdAt;
      break;
    case "Split":
      if (entry.value.state.kind !== "running") return entry.value.state.at;
      break;
    case "End":
      if ("at" in entry.value.state) return entry.value.state.at;
      break;
    case "Result":
      return entry.value.events.at(-1)?.at ?? entry.value.createdAt;
    case "Tool":
      return entry.value.since;
    case "Computer":
      return entry.value.awaySince;
    case "Compass":
    case "Garden":
    case "Own":
    case "Refused":
    case "TeamLesson":
      return entry.value.at;
    case "Design": {
      const asking = askedByDesigner(entry.value);
      if (asking) return askedAt(asking.block);
      const asked = questionAt(entry.value);
      if (asked) return asked;
      break;
    }
    case "Workflow":
    case "Lesson": {
      const { id, state } = entry.value;
      const asking = askingBlock(entry.value);
      if (asking) return askedAt(asking.block);
      const answer = entry.kind === "Workflow" && finalAnswer(entry.value);
      if (answer && answer.kind === "asks") return answer.at;
      // Its CI can run again after it was ready, and it does not wait for the owner then.
      const held = times?.waits.find((w) => w.runId === id);
      if (held?.for === "you") return held.since;
      if ("at" in state && state.at) return state.at;
    }
  }
  return activity.find((a) => a.item === item)?.at;
}

const oldest = (dates: (string | undefined)[]) =>
  dates
    .filter((date) => date !== undefined)
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
