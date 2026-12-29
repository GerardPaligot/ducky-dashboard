import { botsOf } from "../../shared/bots.ts";
import { chiefOf } from "../../shared/blocked.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownTalk } from "../../shared/schema/talks.ts";
import { type Task } from "../../shared/schema/tasks.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { talkOfWork } from "../../shared/talks.ts";
import { taskName } from "../../shared/tasks.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { runOf } from "./work.ts";

// What the page says about the conversation of a task with the Chief of Staff.

// The work whose conversation the owner can start: the workflow of the task, or its last
// agent that writes. Undefined when the task is over, or when nobody could answer.
export function workToTalkAbout(
  { id, completed }: Pick<Task, "id" | "completed">,
  data: Snapshot,
) {
  const run = runOf(id, data);
  if (completed || run?.dismissed) return;
  const launch = data.assignments
    ?.filter(
      (a) =>
        a.taskId === id &&
        a.status === "started" &&
        !a.existingAgentId &&
        profileOf(a.profile).edits,
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const projectId = (run ?? launch)?.projectId;
  const project = data.projects?.find((p) => p.id === projectId);
  if (!project) return;
  const { sourceId } = project;
  const { final } = workflowOf(data.workflows?.saved, sourceId);
  return (
    chiefOf(botsOf(data.bots, sourceId), sourceId, final) &&
    (run?.id ?? launch?.requestId)
  );
}

export function talkLabel({
  orchestrator,
  state,
}: Pick<ShownTalk, "orchestrator" | "state">): { tone?: string; text: string } {
  const tool = orchestratorNames[orchestrator];
  switch (state.kind) {
    case "waiting":
      return {
        text: "It did not start yet. Ducky starts it as soon as it can.",
      };
    case "starting":
      return { text: `It starts. ${tool} does not list it yet.` };
    case "open":
      return { text: "It waits for a message from you or from Ducky." };
    case "working":
      return {
        ducky: { tone: "running", text: "It works for Ducky now." },
        you: { tone: "running", text: "It talks with you now." },
        permission: {
          tone: "waiting",
          text: `It waits for a permission. Answer it in ${tool}.`,
        },
      }[state.for];
    case "failed":
      return { tone: "failed", text: `It did not start. ${state.reason}` };
    case "gone":
      return { tone: "failed", text: `It is no longer in ${tool}.` };
    case "unchecked":
      return {
        tone: "waiting",
        text: `Ducky cannot check it now. ${state.reason}`,
      };
    case "over":
      return {
        text: "The task is over. You can read it until its worktree is removed.",
      };
  }
}

// What the agent of a conversation is about. Work without a task has only a title. Only the
// overview has the conversations, and only the page of a project all its tasks.
export function subjectOf(
  { talk = "" }: Agent,
  overview: Snapshot,
  shown: Snapshot,
) {
  const run = overview.workflows?.runs.find((r) => r.id === talk);
  const taskId = talkOfWork(overview.talks, talk)?.taskId ?? run?.taskId;
  const task = [...shown.tasks, ...overview.tasks].find((t) => t.id === taskId);
  return {
    taskId,
    title: task?.title ?? run?.title ?? (taskId ? taskName(taskId) : "a task"),
  };
}
