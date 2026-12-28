import { resultItem } from "../../../shared/completions.ts";
import { agentName } from "../../../shared/names.ts";
import { type Activity } from "../../../shared/schema/activity.ts";
import { type Agent } from "../../../shared/schema/agents.ts";
import {
  type CompletionEvent,
  type ShownCompletion,
} from "../../../shared/schema/completions.ts";
import { type Assignment } from "../../../shared/schema/launch.ts";
import { type Task } from "../../../shared/schema/tasks.ts";
import { ago, days } from "./basics.ts";
import { botanist, project, task } from "./roadmaps.ts";

// The plants whose task needs no pull request: its agent finds an answer, the Chief of Staff
// checks it, and Ducky completes the task or asks the owner.

const finished = (minutes: number, result: string): CompletionEvent => ({
  ...{ kind: "finished", at: ago(minutes), result },
});

const checking = (minutes: number): CompletionEvent => ({
  ...{ kind: "checking", at: ago(minutes), requestId: crypto.randomUUID() },
  digest: "",
});

const judged = (
  minutes: number,
  answer: Omit<Extract<CompletionEvent, { kind: "judged" }>, "kind" | "at">,
): CompletionEvent => ({ kind: "judged", at: ago(minutes), ...answer });

const inDays = (count: number) => days(-count).slice(0, 10);

const requestId = () => crypto.randomUUID();

const ended: { task: Task; events: CompletionEvent[] }[] = [
  {
    task: task(110, "Find why two plants share one reminder", "plants", {
      completed: true,
    }),
    events: [
      finished(
        96,
        "Both plants have the same **name**, and a reminder finds its plant by the name.\n\n- It happens since the plants can be copied.\n- 3 of the 5 lists read the name, and 2 read the number of the plant.\n\nThe task for the change is #111.",
      ),
      checking(95),
      judged(92, {
        ...{ requestId: requestId(), answer: "complete" },
        reason:
          "The result names the cause and shows it in the code. The task asked for nothing else.",
      }),
      { kind: "closing", at: ago(91) },
      { kind: "completed", at: ago(91), by: "ducky" },
    ],
  },
  {
    task: task(112, "Compare the services for the weather", "plants"),
    events: [
      {
        ...{ kind: "question", at: ago(18), because: "cost" },
        question:
          "The best service costs 4 euros each month. May the comparison have a service that is not free?",
        recommend:
          "Yes, but put the free ones first, and say what each one costs.",
      },
    ],
  },
  {
    task: task(113, "Measure how fast the photos load", "plants"),
    events: [
      finished(
        300,
        "The first photo shows after 0.4 seconds, and it was 1.1 seconds before. The numbers of the new version need one week.",
      ),
      checking(299),
      judged(296, {
        ...{ requestId: requestId(), answer: "keep", until: inDays(5) },
        reason:
          "The first two criteria are met. The third one asks for the numbers of a whole week.",
      }),
    ],
  },
  {
    task: task(114, "Check who can read the notes", "plants"),
    events: [
      finished(
        52,
        "Only the owner of a plant can read its notes. I read the 4 places that load them, and a test covers each one.",
      ),
      checking(51),
      judged(47, {
        ...{ requestId: requestId(), answer: "complete" },
        reason: "Each of the 4 places is checked, with its test.",
      }),
      {
        ...{ kind: "asked", at: ago(47) },
        reason:
          "The check says that the result is complete: Each of the 4 places is checked, with its test. This repository is public, so you read the comment first.",
      },
    ],
  },
];

export const tasks = ended.map((e) => e.task);

export const completions = ended.map(
  ({ events, task: { id: taskId, title } }, i): ShownCompletion => {
    const result = events.findLast((e) => e.kind === "finished");
    return {
      id: "30000000-0000-4000-8000-00000000000" + (i + 1),
      ...{ projectId: project.id, taskId, title, createdAt: ago(400) },
      ...{ events, comment: result?.result },
    };
  },
);

const at = (completion: ShownCompletion) => completion.events.at(-1)!.at;

export const agents = completions.map((c): Agent => ({
  id: "demo-" + c.id,
  ...{ orchestrator: "paseo", canStop: true, canOpen: false, launchId: c.id },
  title: agentName({
    ...{ taskId: c.taskId, bot: botanist, profile: "investigator" },
  }),
  ...{ provider: "claude", account: "claude", status: "done" },
  workspace: { id: c.id, name: c.title },
  taskId: c.taskId,
  taskLinks: [{ taskId: c.taskId, via: "agent" }],
  updatedAt: c.events[0].at,
}));

export const assignments = completions.map((c): Assignment => ({
  ...{ requestId: c.id, projectId: project.id, botId: botanist.id },
  ...{ taskId: c.taskId, workspaceId: c.id, agentId: "demo-" + c.id },
  ...{ profile: "investigator", orchestrator: "paseo", provider: "claude" },
  ...{ status: "started", createdAt: c.createdAt },
}));

const [completed, asking, , ready] = completions;

export const activity: Activity[] = [
  {
    ...{ id: 201, at: at(completed), kind: "task-completed" },
    ...{ item: resultItem(completed.id), title: completed.title },
    detail:
      "The result names the cause and shows it in the code. The task asked for nothing else.",
  },
  ...[asking, ready].map((c, i): Activity => ({
    ...{ id: 202 + i, at: at(c), kind: "result-ready" },
    ...{ item: resultItem(c.id), title: c.title },
  })),
];
