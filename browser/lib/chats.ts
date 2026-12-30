import { hasList } from "../../shared/tasks.ts";
import { useMutation } from "@tanstack/react-query";
import { botsOf } from "../../shared/bots.ts";
import { chatJob, leadJob, talkOf } from "../../shared/chat.ts";
import { isNamed } from "../../shared/names.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Chat, type ChatRequest } from "../../shared/schema/chats.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { holding, isHeld } from "./client.ts";
import { Refused, remote, send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";
import { accountWarning, launchedOf, refreshAccounts } from "./launch.ts";
import { appLink, toolProblem, type Entry } from "./work.ts";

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

// The same for the agent of any conversation that its tool lists.
export function openProblem(agent: Agent, data: Snapshot) {
  if (appLink(agent)) return;
  const tool = orchestratorNames[agent.orchestrator];
  const silent = toolProblem(agent.orchestrator, data);
  if (silent) return `${silent} Ducky keeps the link.`;
  if (agent.canOpen && !remote) return;
  return `${
    agent.canOpen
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
        !toolProblem(chat.orchestrator, data) &&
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

// Without an answer, only the same request can tell what happened.
export const isLost = (error: Error) => !(error instanceof Refused);

function failure(error: Error, { type }: ChatRequest, tool: string) {
  if (!isLost(error)) return error.message;
  if (type === "start")
    return "Ducky gave no answer, so the conversation may have started.";
  if (type === "ask")
    return "Ducky gave no answer, so your message may have arrived.";
  return type === "name"
    ? `Ducky gave no answer, so ${tool} may still show the earlier name. Try again.`
    : "Ducky gave no answer. Try again.";
}

// Starts, links, renames or unlinks one conversation of a project, or writes to it. It then
// closes its dialog, or returns to a panel. `arrived` runs once an agent has the words of
// the owner.
export function useChatChange(from?: Entry, arrived?: () => void) {
  const { data, finish, notify, refresh, report } = useDucky();
  const toolOf = ({ id }: Pick<ChatRequest, "id">) => {
    const chat = data.chats?.find((c) => c.id === id);
    return chat ? orchestratorNames[chat.orchestrator] : "its tool";
  };
  const gone = useGone();
  const { mutate, isPending, isSuccess, error, variables } = useMutation({
    mutationKey: holding("chat"),
    retry: false,
    mutationFn: (request: ChatRequest) =>
      send("/api/chats", request, "Ducky could not do this."),
    onSuccess(answer, request) {
      if (!gone.current) finish(from && { kind: "inspect", entry: from });
      if (request.type === "name") {
        report("Conversation renamed in " + toolOf(request));
        return;
      }
      if (request.type !== "start" && request.type !== "ask") {
        report(`Conversation ${request.type}ed`);
        return;
      }
      const launched = launchedOf(answer);
      const asks = request.type === "ask";
      const tool = asks
        ? toolOf({ id: request.chat })
        : orchestratorNames[request.orchestrator];
      if (launched?.status === "started") {
        arrived?.();
        report(
          asks
            ? "Sent. Open the conversation to answer"
            : "Conversation started" +
                accountWarning(launched.accountChanged, request.orchestrator),
        );
      } else
        notify(
          `Not confirmed. Look in ${tool} before you ${asks ? "send it again" : "start another one"}.`,
          true,
        );
    },
    onError(error, request) {
      if (gone.current) notify(failure(error, request, toolOf(request)), true);
      refreshAccounts();
    },
    onSettled: () => void refresh(),
  });
  return {
    busy: isPending,
    done: isSuccess,
    // The request to repeat as it was.
    lost: error && isLost(error) ? variables : undefined,
    error: error && variables && failure(error, variables, toolOf(variables)),
    act(request: ChatRequest) {
      if (!isHeld("chat")) mutate(request);
    },
  };
}
