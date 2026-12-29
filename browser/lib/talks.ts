import { botsOf } from "../../shared/bots.ts";
import { chiefOf } from "../../shared/blocked.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownTalk, type TalkStart } from "../../shared/schema/talks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { requestsTo, talkOfWork } from "../../shared/talks.ts";
import { taskName } from "../../shared/tasks.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { counted, joined } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { permissionLabel } from "./work.ts";

// What the page says about the conversation of a task with the Chief of Staff.

const chiefAt = (projectId: string | undefined, data: Snapshot) => {
  const project = data.projects?.find((p) => p.id === projectId);
  if (!project) return;
  const { sourceId } = project;
  const { final } = workflowOf(data.workflows?.saved, sourceId);
  return chiefOf(botsOf(data.bots, sourceId), sourceId, final);
};

// The work whose conversation the owner can start: the workflow of the task, or its last
// agent that writes. Undefined when the task is over, or when nobody could answer.
export function workToTalkAbout(
  { run, task, taskId }: Pick<Subject, "run" | "task" | "taskId">,
  data: Snapshot,
) {
  // Of a task that no list has, only its workflow says that it goes on.
  if (task ? task.completed : !run) return;
  if (run?.dismissed) return;
  const launch = data.assignments
    ?.filter(
      (a) =>
        !!taskId &&
        a.taskId === taskId &&
        a.status === "started" &&
        !a.existingAgentId &&
        profileOf(a.profile).edits,
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const { projectId } = run ?? launch ?? {};
  return chiefAt(projectId, data) && (run?.id ?? launch?.requestId);
}

// What the conversation does now, in the same words everywhere. `note` says more.
export type TalkWords = { label: string; tone?: string; note?: string };

export function talkWords({
  orchestrator,
  state,
}: Pick<ShownTalk, "orchestrator" | "state">): TalkWords {
  const tool = orchestratorNames[orchestrator];
  switch (state.kind) {
    case "waiting":
      return {
        label: "Did not start yet",
        note: "Ducky starts it as soon as it can.",
      };
    case "starting":
      return { label: "Starts", note: `${tool} does not list it yet.` };
    case "open":
      return { label: "Waits for a message" };
    case "working":
      return {
        ducky: { tone: "running", label: "Works for Ducky" },
        you: { tone: "running", label: "Talks with you" },
        permission: {
          ...{ tone: "waiting", label: permissionLabel },
          note: `Answer it in ${tool}.`,
        },
      }[state.for];
    case "failed":
      return { tone: "failed", label: "Did not start", note: state.reason };
    case "gone":
      return {
        ...{ tone: "failed", label: "Is gone" },
        note: `It is no longer in ${tool}.`,
      };
    case "unchecked":
      return {
        ...{ tone: "waiting", label: "Not known" },
        note: `Ducky cannot check it now. ${state.reason}`,
      };
    case "over":
      return {
        label: "Task is over",
        note: "You can read it until its worktree is removed.",
      };
  }
}

// The one row of the conversation among the agents of a task.
export type Conversation = {
  // Absent while the task has none, but can have one.
  talk?: ShownTalk;
  agent?: Agent;
  // Absent once it was deleted.
  bot?: Bot;
  tool?: OrchestratorId;
  words: TalkWords;
  // What Ducky asked there until now.
  asked?: string;
  // What the button sends, if the owner can start one or another one.
  start?: Omit<TalkStart, "id">;
};

function askedOf({ agentId, state }: ShownTalk, data: Snapshot) {
  if (!agentId) return;
  const requests = requestsTo(agentId, data.assignments);
  if (requests.length)
    return joined(requests.map(({ count, name }) => counted(count, name)));
  // Nobody knows if one that is gone read it.
  if (state.kind === "working" && state.for === "ducky")
    return "Reads the task";
  return ["open", "over", "working"].includes(state.kind)
    ? "Read the task"
    : undefined;
}

export function conversationOf(subject: Subject): Conversation | undefined {
  const { overview, run, talk: last } = subject;
  const work = workToTalkAbout(subject, overview);
  // Another agent began the task again.
  const talk =
    last?.state.kind === "over" && work && work !== last.work
      ? undefined
      : last;
  if (!talk && !work) return;
  const launches = overview.assignments;
  const started = launches?.find((a) => a.requestId === talk?.id);
  const projectId =
    talk?.projectId ??
    run?.projectId ??
    launches?.find((a) => a.requestId === work)?.projectId;
  // The owner approved a teammate for the final check of this work.
  const approved = run?.steps.find((s) => s.id === "final")?.by;
  const find = (id?: string) => overview.bots?.find((b) => b.id === id);
  const bot = started
    ? find(started.botId)
    : (find(approved) ?? chiefAt(projectId, overview));
  return {
    ...{ talk, bot, agent: talk && subject.talker },
    tool: talk?.orchestrator ?? bot?.settings.orchestrator,
    words: talk ? talkWords(talk) : { label: "No conversation yet" },
    asked: talk && askedOf(talk, overview),
    start:
      work && (!talk || ["failed", "gone"].includes(talk.state.kind))
        ? { work: talk?.work ?? work, replaces: talk?.id }
        : undefined,
  };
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
