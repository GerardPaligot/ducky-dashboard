// What the page and the command say about the conversation of a project.
import { type Agent } from "../schema/agents.ts";
import { type Chat } from "../schema/chats.ts";
import { orchestratorNames } from "../schema/tools.ts";

// Why Ducky does not find it, on any device. Undefined when its tool lists it.
export function lostOf(chat: Chat, agent: Agent | undefined) {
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
