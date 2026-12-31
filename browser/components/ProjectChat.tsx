import { Dialog } from "@base-ui/react/dialog";
import { ChevronDown, CircleX, Hand, MessagesSquare } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { leadJob, talkOf } from "../../shared/chat.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { onChat, useOff } from "../lib/clicking.ts";
import { clickOn } from "../../shared/state/clicked.ts";
import {
  conversationsOf,
  nameOfChat,
  type Conversation,
  type CurrentChat,
} from "../lib/chats.ts";
import { useDucky } from "../lib/ducky.ts";
import { appLink } from "../../shared/state/work.ts";
import { type ChatStep } from "../panels/Chat.tsx";
import { useOpening } from "./AgentLink.tsx";
import { BotPicture } from "./BotTag.tsx";
import { takeName } from "./ChatName.tsx";
import { ClickNote } from "./ClickNotes.tsx";
import { ActButton, Reason } from "./ui.tsx";

// The only place that says that a conversation needs the owner.
function signOf({ agent, state }: CurrentChat) {
  if (state.kind === "gone")
    return { Icon: CircleX, tone: "failed", text: "Gone" };
  if (state.kind === "unconfirmed")
    return { Icon: CircleX, tone: "waiting", text: "Not confirmed" };
  if (agent?.status === "waiting")
    return { Icon: Hand, tone: "waiting", text: "Waits for you" };
}

function stepsOf({
  bot,
  botId,
  chat,
  left,
  misnamed,
}: Conversation): [ChatStep | undefined, string][] {
  const unlink: [ChatStep, string] = ["unlink", "Unlink"];
  if (left) return [unlink];
  return [
    ...(misnamed ? [[undefined, takeName] as [undefined, string]] : []),
    // Its tool must still list it.
    ...(!botId && chat?.agent
      ? [["give", "Give it a teammate"] as [ChatStep, string]]
      : []),
    ["start", "Start a new one"],
    ...(talkOf(bot) === leadJob
      ? []
      : [["link", "Link another one"] as [ChatStep, string]]),
    unlink,
  ];
}

// The conversations of a project, and the teammates that have none yet.
export function ProjectChats({
  project,
  covered,
}: {
  project: DuckyProject;
  // A dialog is open. It keeps the keyboard, also while its button cannot be used.
  covered: boolean;
}) {
  const { data } = useDucky();
  const row = useRef<HTMLDivElement>(null);
  const focused = useRef<string>(undefined);
  // A change can remove the button that has the focus, as an unlink does. It can also
  // remove the one that a dialog returns the focus to, just before the dialog does.
  useEffect(() => {
    if (
      focused.current === undefined ||
      document.activeElement !== document.body ||
      covered
    )
      return;
    const chats = row.current!;
    const all = [...chats.querySelectorAll<HTMLElement>(".project-chat")];
    const same = all.find((el) => el.dataset.bot === focused.current);
    // A dialog whose button is gone gives the focus to an older element, just after this.
    queueMicrotask(() => {
      if (!chats.contains(document.activeElement))
        (same ?? all[0]).querySelector<HTMLElement>("a, button")?.focus();
    });
  });
  const conversations = conversationsOf(data, project);
  return (
    <>
      <div
        className="conversations"
        role="group"
        aria-label="Conversations"
        ref={row}
        onFocus={({ target }) => {
          focused.current =
            target.closest<HTMLElement>(".project-chat")?.dataset.bot;
        }}
        onBlur={({ relatedTarget }) => {
          // The focus comes back from a dialog.
          if (!relatedTarget?.closest("[role=dialog]"))
            focused.current = undefined;
        }}
      >
        <span aria-hidden>Conversations</span>
        {conversations.map((c) => (
          <ProjectChat key={c.botId ?? ""} project={project} conversation={c} />
        ))}
      </div>
      <ClickNote
        on={conversations.flatMap((c) => onChat(project.id, c.botId))}
      />
    </>
  );
}

// Opens one conversation, or offers one.
function ProjectChat({
  project,
  conversation,
}: {
  project: DuckyProject;
  conversation: Conversation;
}) {
  const { data, show } = useDucky();
  const opening = useOpening();
  const place = useRef<HTMLDivElement>(null);
  const [choosing, setChoosing] = useState(false);
  const { bot, botId, chat, left } = conversation;
  const ask = (step?: ChatStep) => show({ kind: "chat", project, botId, step });
  const openable = chat?.problem ? undefined : chat?.agent;
  const link = openable && appLink(openable);
  const on = onChat(project.id, botId);
  const off = useOff(on);
  const click = clickOn(on, data);
  const sign = chat && !click && signOf(chat);
  const note =
    opening.wait ?? click?.label ?? (chat ? left : "No conversation");
  const change = bot
    ? "Change the conversation with " + bot.name
    : "Change the project chat";
  const face = (
    <>
      {bot ? <BotPicture picture={bot.picture} /> : <MessagesSquare />}
      <span className="chat-face">
        <span>{nameOfChat(bot)}</span>
        {note && <small>{note}</small>}
        {sign && (
          <span className={"chat-sign " + sign.tone}>
            <sign.Icon />
            {sign.text}
          </span>
        )}
      </span>
    </>
  );
  return (
    <div
      className={"project-chat" + (chat ? "" : " vacant")}
      data-bot={botId ?? ""}
      ref={place}
    >
      {link ? (
        <a className="secondary" href={link}>
          {face}
        </a>
      ) : (
        <button
          className="secondary"
          // A disabled button would lose the focus.
          aria-disabled={opening.isPending}
          onClick={() => {
            if (!openable) ask();
            else if (!opening.isPending) opening.mutate(openable);
          }}
        >
          {face}
        </button>
      )}
      {chat && (
        // The menu of Base UI would add 80 kB to the page. Every dialog uses this.
        <Dialog.Root open={choosing} onOpenChange={setChoosing} modal={false}>
          <Dialog.Trigger className="secondary" aria-label={change}>
            <ChevronDown />
          </Dialog.Trigger>
          <Dialog.Portal container={place}>
            <Dialog.Popup className="menu" aria-label={change}>
              {stepsOf(conversation).map(([step, text]) => (
                <ActButton
                  key={text}
                  off={off}
                  onClick={() => {
                    setChoosing(false);
                    ask(step);
                  }}
                >
                  {text}
                </ActButton>
              ))}
              <Reason>{off}</Reason>
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </div>
  );
}
