import { botsOf } from "../../shared/bots.ts";
import { askingBlock, chiefOf } from "../../shared/blocked.ts";
import { completionOf, completionState } from "../../shared/completions.ts";
import { isOpen, needsReview, whyYou } from "../../shared/designs.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Assignment } from "../../shared/schema/launch.ts";
import { profileOf } from "../../shared/schema/profiles.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownTalk, type TalkStart } from "../../shared/schema/talks.ts";
import {
  orchestratorNames,
  type OrchestratorId,
} from "../../shared/schema/tools.ts";
import { requestsTo, talkOfTask, talkOfWork } from "../../shared/talks.ts";
import { taskName } from "../../shared/tasks.ts";
import { workflowOf } from "../../shared/workflows-bots.ts";
import { finalAnswer } from "../../shared/workflows-runs.ts";
import { askedByDesigner, type Asking } from "./blocked.ts";
import { counted, joined } from "./stage-line.ts";
import { type Subject } from "./stage-subject.ts";
import { designOf, permissionLabel, runOf } from "./work.ts";

// What the page says about the conversation of a task with the Chief of Staff.

// Its name when its bot is not known any more.
export const chiefName = "Chief of Staff";

const chiefAt = (projectId: string | undefined, data: Snapshot) => {
  const project = data.projects?.find((p) => p.id === projectId);
  if (!project) return;
  const { sourceId } = project;
  const { final } = workflowOf(data.workflows?.saved, sourceId);
  return chiefOf(botsOf(data.bots, sourceId), sourceId, final);
};

// The work whose conversation the owner can start: the design of the task until its builder
// starts, then its workflow or its last agent that writes. Undefined when the task is over, or
// when nobody could answer.
export function workToTalkAbout(
  {
    design,
    run,
    task,
    taskId,
  }: Pick<Subject, "design" | "run" | "task" | "taskId">,
  data: Snapshot,
) {
  if (task?.completed) return;
  const { assignments = [] } = data;
  const drawn =
    design &&
    design.state.kind !== "stopped" &&
    !assignments.some((a) => a.requestId === design.builder.requestId)
      ? { ...design, id: design.builder.requestId }
      : undefined;
  // Of a task that no list has, only these two say that it goes on.
  if (!task && !run && !drawn) return;
  const launch = assignments
    .filter(
      (a) =>
        !!taskId &&
        a.taskId === taskId &&
        a.status === "started" &&
        !a.existingAgentId &&
        profileOf(a.profile).edits,
    )
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const code = run ?? (launch && { ...launch, id: launch.requestId });
  const work =
    drawn && !(code && Date.parse(code.createdAt) > Date.parse(drawn.createdAt))
      ? drawn
      : code;
  if (!work || ("dismissed" in work && work.dismissed)) return;
  const { id, projectId } = work;
  const chief = "chief" in work ? work.chief : undefined;
  return chief || chiefAt(projectId, data) ? { id, projectId } : undefined;
}

// What the conversation does now, in the same words everywhere. `note` says more.
export type TalkWords = { label: string; tone?: string; note?: string };

export function talkWords(
  { orchestrator, state }: Pick<ShownTalk, "orchestrator" | "state">,
  agent?: Pick<Agent, "status">,
): TalkWords {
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
      return agent?.status === "failed"
        ? {
            ...{ tone: "failed", label: "Last turn failed" },
            note: "The next message can still work.",
          }
        : { label: "Waits for a message" };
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
  projectId?: string;
  words: TalkWords;
  // What Ducky asked there until now.
  asked?: string;
  // What the button sends, if the owner can start one or another one.
  start?: Omit<TalkStart, "id">;
};

function askedOf(
  { agentId, state }: ShownTalk,
  { assignments }: Snapshot,
  agent?: Agent,
  launch?: Assignment,
) {
  if (!agentId) return;
  const requests = requestsTo(agentId, assignments);
  if (requests.length)
    return joined(requests.map(({ count, name }) => counted(count, name)));
  // Its first turn, which can wait for a permission.
  if (state.kind === "working" && state.for !== "you" && !launch?.ended)
    return "Reads the task";
  // Nobody knows if one that is gone or that failed read it.
  return ["open", "over", "working"].includes(state.kind) &&
    agent?.status !== "failed"
    ? "Read the task"
    : undefined;
}

export function conversationOf(subject: Subject): Conversation | undefined {
  const { design, overview, run, talk: last } = subject;
  const work = workToTalkAbout(subject, overview);
  // Another agent began the task again.
  const talk =
    last?.state.kind === "over" && work && work.id !== last.work
      ? undefined
      : last;
  const about = talk?.work ?? work?.id;
  if (!about) return;
  const launch = overview.assignments?.find((a) => a.requestId === talk?.id);
  const projectId = talk?.projectId ?? work?.projectId;
  const chief = [
    design && { ...design, id: design.builder.requestId },
    run,
  ].find((w) => w?.id === about && w.chief)?.chief;
  const find = (id?: string) => overview.bots?.find((b) => b.id === id);
  const bot = launch
    ? find(launch.botId)
    : chief
      ? find(chief.botId)
      : chiefAt(projectId, overview);
  const agent = talk && subject.talker;
  return {
    ...{ talk, bot, agent, projectId },
    tool:
      talk?.orchestrator ?? chief?.orchestrator ?? bot?.settings.orchestrator,
    words: talk ? talkWords(talk, agent) : { label: "No conversation yet" },
    asked: talk && askedOf(talk, overview, agent, launch),
    start:
      work && (!talk || ["failed", "gone"].includes(talk.state.kind))
        ? { work: about, replaces: talk?.id }
        : undefined,
  };
}

// The Chief of Staff in the row of a task, among its agents.
export type ChiefAtWork = {
  id: string;
  // Absent while no list has it.
  agent?: Agent;
  bot?: Bot;
  tool: OrchestratorId;
  words: TalkWords;
};

// Whether the Chief of Staff asks the owner something about this task: about its design, about
// its blocked agent, about its result, or at its final check.
function asksOwner(taskId: string, data: Snapshot) {
  const passedOn = (asking?: Asking) =>
    !!asking?.block.answer?.answers.some((a) => a.answer === "ask");
  const design = designOf(taskId, data);
  if (design && isOpen(design))
    return (
      passedOn(askedByDesigner(design)) ||
      (needsReview(design) && !!whyYou(design))
    );
  const result = completionOf(data.completions, taskId);
  const state = result && completionState(result);
  // Without a question, it is Ducky or the agent that asks.
  if (state?.kind === "asks" && state.question) return true;
  const run = runOf(taskId, data);
  if (!run || run.dismissed) return false;
  return passedOn(askingBlock(run)) || finalAnswer(run)?.kind === "asks";
}

// Only while it works on the task or asks the owner about it. It is no agent of the task
// for the rules that say who works there.
export function chiefAtWork(
  taskId: string,
  data: Snapshot,
): ChiefAtWork | undefined {
  const talk = talkOfTask(data.talks, taskId);
  if (!talk || talk.state.kind === "over") return;
  const works = talk.state.kind === "working";
  if (!works && !asksOwner(taskId, data)) return;
  const agent = data.agents.find((a) => a.id === talk.agentId);
  const launch = data.assignments?.find((a) => a.requestId === talk.id);
  return {
    ...{ id: talk.id, agent, tool: talk.orchestrator },
    bot: data.bots?.find((b) => b.id === launch?.botId),
    words: works
      ? talkWords(talk, agent)
      : { label: "Asks you", tone: "waiting" },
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
