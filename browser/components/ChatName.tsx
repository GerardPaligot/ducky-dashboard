import { Tag } from "lucide-react";
import { useState } from "react";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { nameOfChat, useChatChange, type Conversation } from "../lib/chats.ts";
import { onChat } from "../lib/clicking.ts";
import { clickOn } from "../../shared/state/clicked.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Entry } from "../../shared/state/work.ts";
import { ActButton, Reason } from "./ui.tsx";

export const takeName = "Use the name of the teammate";

// Says that a conversation has another name in its tool, and gives it the one of its
// teammate.
export function ChatName({
  project,
  conversation: { bot, botId, chat, misnamed } = {},
  from,
}: {
  project: DuckyProject;
  conversation?: Conversation;
  // The panel to stay on. Without one, the dialog closes.
  from?: Entry;
}) {
  const { data, finish } = useDucky();
  const on = onChat(project.id, botId, chat?.agent?.id);
  const { act, off } = useChatChange(
    on,
    from ? { entry: from } : { kind: "chat", project, botId },
  );
  // The panel can show the earlier name until the next refresh of its tool.
  const [done, setDone] = useState(false);
  if (!misnamed || !chat?.agent || !bot || done) return null;
  const { id, projectId, orchestrator } = chat;
  return (
    <>
      <p className="wrap-anywhere">
        Its name in {orchestratorNames[orchestrator]} is “{chat.agent.title}”,
        not “{bot.name}”.
      </p>
      <ActButton
        className="secondary mb-4"
        off={off}
        onClick={() => {
          const accepted = act(
            { type: "name", id, projectId },
            nameOfChat(bot),
            () => setDone(true),
          );
          if (accepted && !from) finish();
        }}
      >
        <Tag />
        {clickOn(on, data)?.label ?? takeName}
      </ActButton>
      {from && <Reason>{off}</Reason>}
    </>
  );
}
