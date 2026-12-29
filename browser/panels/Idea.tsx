import { Dialog } from "@base-ui/react/dialog";
import { Send } from "lucide-react";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import {
  canCreateIssues,
  chatJob,
  chatMessage,
  talkOf,
} from "../../shared/chat.ts";
import { askIdea, notNow } from "../../shared/ideas.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { botCard } from "../components/BotChoice.tsx";
import { Cards } from "../components/Cards.tsx";
import { conversationsOf, useChatChange } from "../lib/chats.ts";
import { stored } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { type Popup } from "../lib/popup.ts";
import { projectProblem } from "../lib/work.ts";
import {
  Failure,
  IdeaField,
  Place,
  PromptPreview,
  Start,
  type Idea,
} from "./Chat.tsx";

type Props = { project: DuckyProject };

// This tab of the browser keeps the words until an agent has them.
function useWords({ id }: DuckyProject) {
  const name = stored("idea." + id);
  const [words, setWords] = useState(() => sessionStorage.getItem(name) ?? "");
  return {
    words,
    write(text: string) {
      setWords(text);
      sessionStorage.setItem(name, text);
    },
    forget: () => sessionStorage.removeItem(name),
  };
}

// Another Assistant can have another form, so the keyboard stays on its card.
const focusChosen = (group: HTMLElement | null) =>
  group?.querySelector<HTMLElement>("input:checked")?.focus();

const chatOf = (
  data: Parameters<typeof conversationsOf>[0],
  project: DuckyProject,
  bot: Bot,
) => conversationsOf(data, project).find((c) => c.botId === bot.id)?.chat;

// Gives an idea to an Assistant of the project, in its conversation or in a new one.
function NewIdea({ project }: Props) {
  const { data } = useDucky();
  const draft = useWords(project);
  const team = botsOf(data.bots, project.sourceId).filter(
    (b) => talkOf(b) === chatJob,
  );
  // The form stays as it is while its own request changes the conversation.
  const choose = (bot?: Bot) => ({
    bot,
    chat: bot && chatOf(data, project, bot),
  });
  const isOpen = (b: Bot) =>
    (chatOf(data, project, b)?.state.kind ?? "gone") !== "gone";
  const [{ bot, chat, moved }, setChosen] = useState<
    ReturnType<typeof choose> & { moved?: true }
  >(() => choose(team.find(isOpen) ?? team[0]));
  const idea: Idea = {
    ...draft,
    teammates: bot && team.length > 1 && (
      <div ref={moved && focusChosen}>
        <Cards
          legend="Teammate"
          cards={team.map((b) =>
            botCard(b, b.id === bot.id, () =>
              setChosen({ ...choose(b), moved: true }),
            ),
          )}
        />
      </div>
    ),
  };
  return bot && chat && chat.state.kind !== "gone" ? (
    <Ask key={bot.id} project={project} bot={bot} chatId={chat.id} {...idea} />
  ) : (
    <Start
      key={bot?.id}
      project={project}
      bot={bot}
      earlier={chat}
      idea={idea}
    />
  );
}

function Ask({
  project,
  bot: { id: botId },
  chatId,
  ...idea
}: Idea & { project: DuckyProject; bot: Bot; chatId: string }) {
  const { close, data } = useDucky();
  const { busy, error, lost, act } = useChatChange(undefined, idea.forget);
  // A retry must never send it a second time.
  const [id] = useState(() => crypto.randomUUID());
  const bot = data.bots?.find((b) => b.id === botId);
  const chat = conversationsOf(data, project).find(
    (c) => c.chat?.id === chatId,
  )?.chat;
  const instructions = askIdea(idea.words);
  const prompt = bot
    ? chatMessage(project, { bot, instructions }, canCreateIssues(project, bot))
    : "";
  const problem =
    projectProblem(project, data) ??
    (bot && chat
      ? (chat.lost ?? (chat.agent && notNow(chat.agent)))
      : "This conversation changed. Close this form, then open it again.");
  const ready = !problem && !!idea.words.trim();
  return (
    <>
      <Dialog.Title>New task from an idea</Dialog.Title>
      <Place project={project} bot={idea.teammates ? undefined : bot} />
      <fieldset disabled={busy || !!lost}>
        {idea.teammates}
        <IdeaField {...idea} />
        {chat && (
          <small className="mb-3">
            It goes to the open conversation in{" "}
            {orchestratorNames[chat.orchestrator]}. You answer the questions
            there.
          </small>
        )}
        <PromptPreview prompt={prompt} />
      </fieldset>
      <Failure>
        {busy
          ? undefined
          : lost
            ? `${error} Try again here. This does not send it twice.`
            : (problem ?? error)}
      </Failure>
      <div className="flex justify-end gap-2">
        <button className="secondary" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy || (!lost && !ready)}
          onClick={() =>
            act(
              lost ?? {
                ...{ type: "ask", id, projectId: project.id, chat: chatId },
                ...{ instructions, prompt },
              },
            )
          }
        >
          <Send />
          {busy ? "Sending…" : lost ? "Try again" : "Send idea"}
        </button>
      </div>
    </>
  );
}

export const idea: Popup<Props> = {
  className: "project-form launch-form",
  Content: NewIdea,
};
