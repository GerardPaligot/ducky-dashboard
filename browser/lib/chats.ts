import { agentProblem } from "../../shared/state/computers.ts";
import { hasList } from "../../shared/tasks.ts";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import { chatJob, leadJob, talkOf } from "../../shared/chat.ts";
import { isNamed } from "../../shared/names.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Chat, type ChatRequest } from "../../shared/schema/chats.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { useClick, useFailed, useOff } from "./clicking.ts";
import { type Again } from "./clicks.ts";
import { remote } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useForm } from "./forms.ts";
import { accountWarning, launchedOf } from "./launch.ts";
import { appLink } from "../../shared/state/work.ts";

// Why Ducky does not find it, on any device. Undefined when its tool lists it.
function lostOf(chat: Chat, agent: Agent | undefined) {
  const { orchestrator, state } = chat;
  const tool = orchestratorNames[orchestrator];
  if (state.kind === "gone")
    return `${tool} does not have this conversation any more. It was archived or deleted there.`;
  if (state.kind === "unconfirmed")
    return `Ducky does not know if this conversation started. Look in ${tool} first. Ducky does not start another one by itself.`;
  if (state.kind === "unchecked")
    return `Ducky cannot check this conversation now, and keeps the link. ${state.reason}`;
  if (!agent || state.kind === "starting")
    return `This conversation started. ${tool} does not list it yet, so try again in a moment.`;
}

// Whether its tool can show it, on the computer of Ducky.
export const canOpen = (
  { canOpen, orchestrator }: Agent,
  { cannotShow }: Snapshot,
) => canOpen && !cannotShow?.tools?.includes(orchestrator);

// The same for the agent of any conversation that its tool lists.
export function openProblem(agent: Agent, data: Snapshot) {
  if (appLink(agent)) return;
  const tool = orchestratorNames[agent.orchestrator];
  const silent = agentProblem(agent, data);
  if (silent) return `${silent} Ducky keeps the link.`;
  const shows = canOpen(agent, data);
  if (shows && !remote) return;
  return `${
    shows
      ? `${tool} can open this conversation only on your Mac.`
      : "Ducky cannot open this conversation from here."
  } In ${tool}, look for “${agent.title}”.`;
}

function current(chat: Chat, data: Snapshot) {
  const agent = data.agents.find((a) => a.id === chat.agentId);
  const lost = lostOf(chat, agent);
  return {
    ...{ ...chat, agent, lost },
    // Why Ducky cannot open it on this device. Undefined when it can.
    problem: lost ?? openProblem(agent!, data),
  };
}

export type CurrentChat = ReturnType<typeof current>;

// The place of one conversation in a project. Each teammate has one, and so has the
// conversation without a teammate.
export type Conversation = {
  botId?: string;
  bot?: Bot;
  chat?: CurrentChat;
  // Its tool shows it with another name than the one of its teammate.
  misnamed?: boolean;
  // Why its teammate cannot have another one here.
  left?: "Deleted" | "Another kind";
};

export function conversationsOf(
  data: Snapshot,
  project: DuckyProject,
): Conversation[] {
  const { id, sourceId } = project;
  const chats = (data.chats ?? [])
    .filter((c) => c.projectId === id)
    .map((c) => current(c, data));
  // A plan needs tasks, so nothing offers one without a list.
  const team = botsOf(data.bots, sourceId).filter(
    (b) =>
      talkOf(b) &&
      (talkOf(b) !== leadJob ||
        hasList(project) ||
        chats.some((c) => c.botId === b.id)),
  );
  const plain = chats.find((c) => !c.botId);
  return [
    ...(plain || !team.some((b) => talkOf(b) === chatJob)
      ? [{ chat: plain }]
      : []),
    ...team.map((bot) => {
      const chat = chats.find((c) => c.botId === bot.id);
      const misnamed =
        chat?.state.kind === "open" &&
        !!chat.agent &&
        !agentProblem(chat.agent, data) &&
        !isNamed(chat.agent, bot.name);
      return { botId: bot.id, bot, chat, misnamed };
    }),
    ...chats
      .filter((c) => c.botId && !team.some((b) => b.id === c.botId))
      .map((chat): Conversation => {
        const { botId } = chat;
        const bot = data.bots?.find((b) => b.id === botId);
        const left = !bot || bot.deleted ? "Deleted" : "Another kind";
        return { botId, bot, chat, left };
      }),
  ];
}

export const onlyStarted =
  "Ducky gives the state of the project only to a conversation that it starts, so you cannot link an existing one to this teammate.";

// Why this teammate cannot get a conversation in the project.
export function leadProblem(data: Snapshot, project: DuckyProject, bot?: Bot) {
  if (!bot || talkOf(bot) !== leadJob) return;
  const other = conversationsOf(data, project).find(
    (c) => c.chat && talkOf(c.bot) === leadJob && c.botId !== bot.id,
  )?.bot;
  return (
    other &&
    `${other.name} already leads the work of this project. Unlink its conversation first.`
  );
}

// What becomes in its tool of a conversation that a teammate or a project gives up.
export function leftBehind(
  { orchestrator, state }: Chat,
  which: "The earlier" | "This" | "Its" = "The earlier",
) {
  const tool = orchestratorNames[orchestrator];
  if (state.kind === "gone")
    return `${which} conversation is not in ${tool} any more.`;
  return `${which} conversation stays in ${tool}${
    state.kind === "unconfirmed" ? ", if it started" : ""
  }. Ducky does not stop, archive or delete it.`;
}

// What a conversation without a teammate is called.
export const nameOfChat = (bot?: Pick<Bot, "name">) =>
  bot?.name ?? "Project chat";

// Starts, links, renames or unlinks one conversation of a project, or writes to it. `on` is
// from `onChat`, and `again` is what Try again opens. `arrived` runs once an agent has the
// words of the owner, and can say it in other words.
export function useChatChange(on: string[], again: Again) {
  const { data } = useDucky();
  const click = useClick();
  const form = useForm();
  const toolOf = (id: string) => {
    const chat = data.chats?.find((c) => c.id === id);
    return chat ? orchestratorNames[chat.orchestrator] : "its tool";
  };
  function saidOf(request: ChatRequest, body?: unknown) {
    if (request.type === "name")
      return "Conversation renamed in " + toolOf(request.id);
    if (request.type === "ask") return "Sent. Open the conversation to answer";
    if (request.type !== "start") return `Conversation ${request.type}ed`;
    return (
      "Conversation started" +
      accountWarning(!!launchedOf(body)?.accountChanged, request.orchestrator)
    );
  }
  return {
    off: useOff(on),
    act: (
      request: ChatRequest,
      title: string,
      arrived?: () => string | void,
    ): boolean =>
      click({
        ...{ kind: "chat", request, title, on, again, form },
        said(body) {
          return arrived?.() || saidOf(request, body);
        },
      }),
  };
}

// The request that got no answer, for a form that opens again. Only the same one can tell what
// happened. Undefined once Ducky lists the conversation, because then another one can start.
export function useLost() {
  const { data } = useDucky();
  const failed = useFailed({ form: useForm() });
  const [lost] = useState(() =>
    failed?.kind === "chat" &&
    failed.phase === "unsure" &&
    !data.chats?.some((c) => c.id === failed.request.id)
      ? failed
      : undefined,
  );
  return lost && { request: lost.request as ChatRequest, title: lost.title };
}
