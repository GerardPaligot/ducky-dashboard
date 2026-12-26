import { useMutation } from "@tanstack/react-query";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Chat, type ChatRequest } from "../../shared/schema/chats.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { holding, isHeld } from "./client.ts";
import { Refused, remote, send } from "./connection.ts";
import { useDucky } from "./ducky.ts";
import { useGone } from "./gone.ts";
import { accountWarning, launchedOf, refreshAccounts } from "./launch.ts";
import { appLink, toolProblem } from "./work.ts";

// Why Ducky cannot open it on this device. Undefined when it can.
function problemOf(chat: Chat, agent: Agent | undefined, data: Snapshot) {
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
  if (appLink(agent)) return;
  const silent = toolProblem(orchestrator, data);
  if (silent) return `${silent} Ducky keeps the link.`;
  if (agent.canOpen && !remote) return;
  return `${
    agent.canOpen
      ? `${tool} can open this conversation only on your Mac.`
      : "Ducky cannot open this conversation from here."
  } In ${tool}, look for “${agent.title}”.`;
}

// The conversation of a project, as the overview knows it.
export function chatOf(data: Snapshot, projectId: string) {
  const chat = data.chats?.find((c) => c.projectId === projectId);
  if (!chat) return;
  const agent = data.agents.find((a) => a.chat === projectId);
  return { ...chat, agent, problem: problemOf(chat, agent, data) };
}

export type CurrentChat = NonNullable<ReturnType<typeof chatOf>>;

// What becomes of a conversation that the project does not use any more.
export function leftBehind(
  { orchestrator, state }: CurrentChat,
  which: "The earlier" | "This" = "The earlier",
) {
  const tool = orchestratorNames[orchestrator];
  if (state.kind === "gone")
    return `${which} conversation is not in ${tool} any more.`;
  return `${which} conversation stays in ${tool}${
    state.kind === "unconfirmed" ? ", if it started" : ""
  }. Ducky does not stop, archive or delete it.`;
}

// Without an answer, only the same request can tell what happened.
const isLost = (error: Error) => !(error instanceof Refused);

function failure(error: Error, { type }: ChatRequest) {
  if (!isLost(error)) return error.message;
  return type === "start"
    ? "Ducky gave no answer, so the conversation may have started."
    : "Ducky gave no answer. Try again.";
}

// Starts, links or unlinks the conversation of a project.
export function useChatChange() {
  const { finish, notify, refresh, report } = useDucky();
  const gone = useGone();
  const { mutate, isPending, error, variables } = useMutation({
    mutationKey: holding("chat"),
    retry: false,
    mutationFn: (request: ChatRequest) =>
      send("/api/chats", request, "Ducky could not do this."),
    onSuccess(answer, request) {
      if (!gone.current) finish();
      if (request.type !== "start") {
        report(`Conversation ${request.type}ed`);
        return;
      }
      const { orchestrator } = request;
      const launched = launchedOf(answer);
      if (launched?.status === "started")
        report(
          "Conversation started" +
            accountWarning(launched.accountChanged, orchestrator),
        );
      else
        notify(
          `Not confirmed. Look in ${orchestratorNames[orchestrator]} before you start another one.`,
          true,
        );
    },
    onError(error, request) {
      if (gone.current) notify(failure(error, request), true);
      refreshAccounts();
    },
    onSettled: () => void refresh(),
  });
  return {
    busy: isPending,
    // The request to repeat as it was.
    lost: error && isLost(error) ? variables : undefined,
    error: error && variables && failure(error, variables),
    act(request: ChatRequest) {
      if (!isHeld("chat")) mutate(request);
    },
  };
}
