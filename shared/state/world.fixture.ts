// The invented data of the demo, with the needs that it has no example of. Two tests compare
// what the page and the service say about it.
import { overview } from "../../browser/demo/routes/snapshot.ts";
import { view } from "../../browser/demo/routes/projects.ts";
import { splits } from "../../browser/demo/data/splits.ts";
import { change, read } from "../../browser/demo/state.ts";
import { historyFor } from "../history.ts";
import { type Agent } from "../schema/agents.ts";
import { type LinkedProject } from "../schema/projects.ts";
import { type PR } from "../schema/pulls.ts";
import { type Fix } from "../schema/conflicts.ts";
import { type Finding } from "../schema/findings.ts";
import { type ShownSplit } from "../schema/splits.ts";
import { type ShownTaskEnd } from "../schema/task-ends.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { type Task } from "../schema/tasks.ts";
import { type Saved } from "./answers.ts";

const at = "2026-01-02T10:00:00.000Z";
const repository = "example/notes";
const address = (number: number) =>
  `https://github.com/${repository}/pull/${number}`;

const pull = (number: number, more: Partial<PR> = {}): PR => ({
  ...{ number, title: `Change ${number}`, branch: "topic-" + number },
  ...{ url: address(number), ci: "pending", review: "pending", mine: true },
  ...{ updatedAt: new Date().toISOString(), ...more },
});

const task = (number: number): Task => ({
  ...{ id: `${repository}#${number}`, title: `Work ${number}` },
  url: `https://github.com/${repository}/issues/${number}`,
});

const agent = (
  id: string,
  project: LinkedProject,
  more: Partial<Agent>,
): Agent => ({
  ...{ id, title: "Agent " + id, orchestrator: "paseo", provider: "codex" },
  ...{ canStop: true, canOpen: false, updatedAt: at, unread: false },
  ...{
    status: "waiting",
    workspace: { id: project.workspaceId, name: "Main" },
  },
  ...more,
});

export interface World {
  whole: Snapshot;
  view(id: string): Snapshot;
}

let made: World | undefined;

export function world(): World {
  if (made) return made;
  const notes = read().projects!.find((p) => p.repository === repository)!;
  change((data) => ({
    ...data,
    tasks: [...data.tasks, task(901), task(902), task(903)],
    prs: [
      ...data.prs,
      pull(911, { taskIds: [task(901).id], conflicts: true }),
      pull(912, { taskIds: [task(902).id] }),
      pull(914),
    ],
    agents: [
      ...data.agents,
      agent("permission", notes, { chat: notes.id, talk: "work" }),
    ],
    outside: {
      confirmed: data.outside?.confirmed ?? [],
      asked: [
        ...(data.outside?.asked ?? []),
        { taskId: task(903).id, title: "Work 903", author: "someone", at },
      ],
    },
  }));
  const whole = overview();
  const others = (whole.projects ?? []).filter((p) => p.id !== notes.id);
  const nothing = (number: number): Finding => ({
    ...{ url: address(number), open: [1], requestId: crypto.randomUUID() },
    sent: {
      ...{ state: "nothing", agentId: "permission" },
      ...{ resolved: 0, answered: 0, unanswered: 1 },
    },
  });
  // The tab of the reviews says it for a pull request of a project, so this one is in none.
  const toReview = pull(913, {
    ...{ url: "https://github.com/example/elsewhere/pull/913" },
    ...{ mine: false, reviewRequestedFromMe: true },
  });
  const remain: Fix = { url: address(911), state: "remain" };
  const [, atWork] = splits;
  const held: ShownSplit = {
    ...{ ...atWork, id: "held", projectId: notes.id, taskId: task(901).id },
    parts: atWork.parts.map((part, i) =>
      i === 2
        ? { ...part, state: { kind: "held", reason: "It stopped." } }
        : part,
    ),
  };
  // Its command may have marked the task as done.
  const [failed] = whole.taskEnds!;
  const doubtful: ShownTaskEnd = {
    ...{ ...failed, id: crypto.randomUUID(), title: "Work 904" },
    ...{ taskId: failed.taskId + "4", url: "https://example.com/904" },
    state: { kind: "unknown", at, reason: "Look at the task first." },
  };
  return (made = {
    whole: {
      ...whole,
      prs: [...whole.prs, toReview],
      findings: [...(whole.findings ?? []), nothing(912), nothing(914)],
      fixes: [...(whole.fixes ?? []), remain],
      compass: [
        { projectId: others[0].id, state: "proposed", waits: 2, at },
        { projectId: others[1].id, state: "proposed", waits: 0, at },
        { projectId: others[2].id, state: "stopped", waits: 0, at },
      ],
      splits: [...(whole.splits ?? []), held],
      taskEnds: [...(whole.taskEnds ?? []), doubtful],
    },
    view: (id) => view(whole.projects!.find((p) => p.id === id)!),
  });
}

// What the service has in its hands, after `form` changed the overview.
export function savedOf(
  { view, whole }: World,
  form: (data: Snapshot) => Snapshot,
): Saved {
  const last = { at: Date.parse(at), behind: false, failing: false };
  return {
    overview: { data: form(whole), last },
    project: (id) => ({ data: view(id), last }),
    history: (taskId) => historyOfTask(whole, taskId),
    reports: () => [],
  };
}

export const historyOfTask = (whole: Snapshot, taskId: string) =>
  historyFor(taskId, {
    runs: whole.workflows?.runs ?? [],
    designs: whole.designs ?? [],
    assignments: whole.assignments ?? [],
    projects: whole.projects ?? [],
  });
