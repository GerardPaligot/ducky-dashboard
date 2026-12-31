// What the pages get about the tasks without a pull request.
import { isDeepStrictEqual } from "node:util";
import {
  commentOf,
  isOver,
  isWritten,
  saysEnd,
  writesNoCode,
} from "../shared/completions.ts";
import {
  type Completion,
  type ShownCompletion,
} from "../shared/schema/completions.ts";
import { type Assignment } from "../shared/schema/launch.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Task } from "../shared/schema/tasks.ts";
import { talkJob } from "../shared/talks.ts";
import { requestOf } from "./completions.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { ok, refuse, type Answer } from "./route.ts";
import { type Stores } from "./storage/index.ts";

// How much of a long text of an ended task the pages always have.
const cutAt = 200;

// What the pages see. A task whose agent ended in an older release is here too, because
// nobody told Ducky what that agent found.
export function showCompletions(
  {
    completions,
    designs,
    projects,
    splits,
  }: Pick<Stores, "completions" | "designs" | "projects" | "splits">,
  { agents }: Pick<Catalog, "agents">,
  visible: Pick<DuckyProject, "id">[],
  tasks: Task[],
  recent: Completion[],
): ShownCompletion[] {
  const ids = new Set(visible.map((p) => p.id));
  const all = recent.filter((c) => ids.has(c.projectId));
  // A design has its own page.
  const designed = new Set(designs.all().map((d) => d.id));
  const newest = new Map<string, Assignment>();
  const launches = projects.allAssignments();
  const launched = new Set(launches.map((a) => a.requestId));
  const ofSplits = new Set(
    splits.list().map((s) => s.propose?.launch.requestId),
  );
  for (const a of launches) {
    if (!a.taskId || a.profile === talkJob || a.existingAgentId) continue;
    const last = newest.get(a.taskId);
    if (!last || Date.parse(a.createdAt) >= Date.parse(last.createdAt))
      newest.set(a.taskId, a);
  }
  const older = [...newest.values()].flatMap((a): ShownCompletion[] => {
    const { requestId: id, agentId, createdAt, projectId, status, taskId } = a;
    const agent = agents.find((x) => x.id === agentId);
    const task = tasks.find((t) => t.id === taskId);
    // Only one that the lists show as open can still be completed.
    return task &&
      !task.completed &&
      ids.has(projectId) &&
      status === "started" &&
      !designed.has(id) &&
      writesNoCode(requestOf(a)) &&
      !completions.get(id) &&
      (agent ? !["running", "waiting"].includes(agent.status) : !!a.ended)
      ? [
          {
            ...{ id, projectId, taskId: task.id, title: task.title },
            ...{ createdAt, events: [], unread: true },
          },
        ]
      : [];
  });
  return [
    ...older,
    ...all
      // A task that somebody works on says so itself.
      .filter((c) => saysEnd(c) && launched.has(c.id))
      .map((c): ShownCompletion => {
        if (isOver(c)) return withoutTexts(c);
        const comment = commentOf(c);
        return {
          ...c,
          ...(comment && !isWritten(c) && { comment }),
          ...(ofSplits.has(c.id) && { split: true as const }),
        };
      }),
  ];
}

// There can be many that ended, so the pages ask for the whole texts of the one that they
// show.
function withoutTexts(value: Completion): ShownCompletion {
  const cut = (text: string) =>
    text.length > cutAt ? text.slice(0, cutAt - 1) + "…" : text;
  const events = value.events.map((e) =>
    e.kind === "finished"
      ? { ...e, result: cut(e.result) }
      : e.kind === "approved"
        ? { ...e, comment: cut(e.comment) }
        : e.kind === "evaluated"
          ? { ...e, details: cut(e.details) }
          : e,
  );
  return isDeepStrictEqual(events, value.events)
    ? value
    : { ...value, events, cut: true };
}

// One of them with all its texts.
export function readCompletion(
  { completions, projects }: Pick<Stores, "completions" | "projects">,
  id: string,
): Answer {
  const value = completions.get(id);
  return value && projects.list().some((p) => p.id === value.projectId)
    ? ok(value)
    : refuse(404, "This result is no longer available.");
}
