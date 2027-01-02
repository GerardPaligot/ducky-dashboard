import { Dialog } from "@base-ui/react/dialog";
import { Send } from "lucide-react";
import { useState, type ReactNode } from "react";
import { botsOf } from "../../shared/bots.ts";
import { chatJob, talkOf } from "../../shared/chat.ts";
import { notNow } from "../../shared/ideas.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type Words } from "../../shared/schema/prompts.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import {
  conversationsOf,
  nameOfChat,
  useChatChange,
  useLost,
} from "../lib/chats.ts";
import { onChat } from "../lib/clicking.ts";
import { type Again } from "../lib/clicks.ts";
import { useDucky } from "../lib/ducky.ts";
import { usePrompts } from "../lib/prompts.ts";
import { useKept } from "../lib/forms.ts";
import { projectProblem } from "../../shared/state/work.ts";
import { Failure, Place, PromptPreview, Start } from "../panels/Chat.tsx";
import { botCard } from "./BotChoice.tsx";
import { Cards } from "./Cards.tsx";
import { FormNote } from "./ClickNotes.tsx";
import { PromptProblem } from "./Prompts.tsx";
import { isTooLong, TooLong } from "./TooLong.tsx";
import { ActButton, Reason } from "./ui.tsx";

// What the owner brings to an Assistant, in place of a first question.
export type About = {
  title: string;
  // What it is about, below the title.
  subject?: string;
  // What the owner writes.
  field: ReactNode;
  words: Words;
  // What the owner has to write before there is a prompt.
  missing?: string;
  // What Try again opens.
  again: Again;
  // The button that writes to an open conversation.
  sendName: string;
  // Once an agent has it. With the agent of a conversation that was open. It can say it in
  // other words.
  arrived?: (agent?: Agent) => string | void;
  // The choice between several, in place of the only one that the form offers.
  teammates?: ReactNode;
};

// The teammates of a project that can get it.
export const assistantsOf = (data: Snapshot, { sourceId }: DuckyProject) =>
  botsOf(data.bots, sourceId).filter((b) => talkOf(b) === chatJob);

export const chatOf = (data: Snapshot, project: DuckyProject, bot: Bot) =>
  conversationsOf(data, project).find((c) => c.botId === bot.id)?.chat;

// Another Assistant can have another form, so the keyboard stays on its card.
const focusChosen = (group: HTMLElement | null) =>
  group?.querySelector<HTMLElement>("input:checked")?.focus();

// Sends it to an Assistant of the project, in its conversation or in a new one.
export function ToAssistant({
  project,
  about: given,
}: {
  project: DuckyProject;
  about: About;
}) {
  const { data } = useDucky();
  const team = assistantsOf(data, project);
  // The form stays as it is while its own request changes the conversation.
  const choose = (bot?: Bot) => ({
    bot,
    chat: bot && chatOf(data, project, bot),
  });
  const isOpen = (b: Bot) =>
    (chatOf(data, project, b)?.state.kind ?? "gone") !== "gone";
  const [botId, keepBot] = useKept<string | undefined>(
    "botId",
    () => (team.find(isOpen) ?? team[0])?.id,
    { once: true },
  );
  const [{ bot, chat, moved }, setChosen] = useState<
    ReturnType<typeof choose> & { moved?: true }
  >(() => choose(team.find((b) => b.id === botId) ?? team[0]));
  const about: About = {
    ...given,
    teammates: bot && team.length > 1 && (
      <div ref={moved && focusChosen}>
        <Cards
          legend="Teammate"
          cards={team.map((b) =>
            botCard(b, b.id === bot.id, () => {
              keepBot(b.id);
              setChosen({ ...choose(b), moved: true });
            }),
          )}
        />
      </div>
    ),
  };
  return bot && chat && chat.state.kind !== "gone" ? (
    <Ask
      key={bot.id}
      project={project}
      bot={bot}
      chatId={chat.id}
      about={about}
    />
  ) : (
    <Start
      key={bot?.id}
      project={project}
      bot={bot}
      earlier={chat}
      about={about}
    />
  );
}

function Ask({
  project,
  bot: { id: botId },
  chatId,
  about,
}: {
  project: DuckyProject;
  bot: Bot;
  chatId: string;
  about: About;
}) {
  const { close, data, finish } = useDucky();
  const lost = useLost();
  const { off, act } = useChatChange(onChat(project.id, botId), about.again);
  // A retry must never send it a second time.
  const [id] = useKept("id", () => crypto.randomUUID(), { text: true });
  const bot = data.bots?.find((b) => b.id === botId);
  const chat = conversationsOf(data, project).find(
    (c) => c.chat?.id === chatId,
  )?.chat;
  const asking = usePrompts<"chat">(
    bot &&
      !about.missing && {
        ...{ kind: "chat", words: about.words },
        request: { type: "ask", id, projectId: project.id, chat: chatId },
      },
  );
  const { call } = asking;
  const problem =
    projectProblem(project, data) ??
    (bot && chat
      ? (chat.lost ?? (chat.agent && notNow(chat.agent)))
      : "This conversation changed. Close this form, then open it again.");
  const ready = !problem && !!call && !isTooLong(asking);
  const arrived = () => about.arrived?.(chat?.agent);
  return (
    <>
      <Dialog.Title>{about.title}</Dialog.Title>
      {about.subject && <p>{about.subject}</p>}
      <Place project={project} bot={about.teammates ? undefined : bot} />
      <FormNote />
      <fieldset disabled={!!lost}>
        {about.teammates}
        {about.field}
        {chat && (
          <small className="mb-3">
            It goes to the open conversation in{" "}
            {orchestratorNames[chat.orchestrator]}. You answer the questions
            there.
          </small>
        )}
        <TooLong {...asking} />
        <PromptProblem {...asking} />
        <PromptPreview {...asking} missing={about.missing} />
      </fieldset>
      {lost ? (
        <p>Try again here. This does not send it twice.</p>
      ) : (
        // Its own message can be why the agent works now.
        !off && <Failure>{problem}</Failure>
      )}
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          disabled={!lost && !ready}
          off={off}
          onClick={() => {
            const accepted = lost
              ? act(lost.request, lost.title, arrived)
              : !!call && act(call.request, nameOfChat(bot), arrived);
            if (accepted) finish();
          }}
        >
          <Send />
          {lost ? "Try again" : about.sendName}
        </ActButton>
      </div>
      <Reason>{off}</Reason>
    </>
  );
}
