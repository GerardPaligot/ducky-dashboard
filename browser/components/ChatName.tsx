import { Tag } from "lucide-react";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { useChatChange, type Conversation } from "../lib/chats.ts";
import { type Entry } from "../lib/work.ts";

export const takeName = "Use the name of the teammate";

// Says that a conversation has another name in its tool, and gives it the one of its
// teammate.
export function ChatName({
  conversation: { bot, chat, misnamed } = {},
  from,
}: {
  conversation?: Conversation;
  // The panel to stay on. Without one, the dialog closes.
  from?: Entry;
}) {
  const { act, busy, done, error } = useChatChange(from);
  // The panel can show the earlier name until the next refresh.
  if (!misnamed || !chat?.agent || !bot || done) return null;
  const { id, projectId, orchestrator } = chat;
  return (
    <>
      <p className="wrap-anywhere">
        Its name in {orchestratorNames[orchestrator]} is “{chat.agent.title}”,
        not “{bot.name}”.
      </p>
      <button
        className="secondary mb-4"
        disabled={busy}
        onClick={() => act({ type: "name", id, projectId })}
      >
        <Tag />
        {busy ? "Renaming…" : takeName}
      </button>
      {error && (
        <p role="alert" className="failed">
          {error}
        </p>
      )}
    </>
  );
}
