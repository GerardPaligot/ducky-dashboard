import { pathOf } from "../../shared/places.ts";
import { agentsOff } from "../../shared/services.ts";
import { homeOf } from "../../services/none/index.ts";
import { toolNames } from "../../services/index.ts";
import { Dialog } from "@base-ui/react/dialog";
import { Copy, Link, MessagesSquare, Unlink2, UserPlus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { botsOf } from "../../shared/bots.ts";
import {
  canCreateIssues,
  chatJob,
  chatPrompt,
  chatRules,
  leadJob,
  talkOf,
} from "../../shared/chat.ts";
import { askIdea, ideaLimit } from "../../shared/ideas.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { instructionLimit, promptLimit } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import {
  orchestratorId,
  orchestratorNames,
} from "../../shared/schema/tools.ts";
import {
  BotAlert,
  botCard,
  botCards,
  missingBot,
  useBotChoice,
} from "../components/BotChoice.tsx";
import { BotForm } from "../components/BotForm.tsx";
import { BotPicture, BotTag } from "../components/BotTag.tsx";
import { Cards, CreateCard } from "../components/Cards.tsx";
import { ChatName } from "../components/ChatName.tsx";
import { FormNote } from "../components/ClickNotes.tsx";
import { LaunchDetails, useWorktree } from "../components/LaunchDetails.tsx";
import { TooLong } from "../components/TooLong.tsx";
import { ActButton, Empty, Reason } from "../components/ui.tsx";
import {
  conversationsOf,
  leadProblem,
  leftBehind,
  nameOfChat,
  onlyStarted,
  useChatChange,
  useLost,
  type CurrentChat,
} from "../lib/chats.ts";
import { onChat, useOff } from "../lib/clicking.ts";
import { demoMode } from "../lib/connection.ts";
import { useCopy } from "../lib/copy.ts";
import {
  agentProblem,
  rootsOf,
  runsOnOf,
} from "../../shared/state/computers.ts";
import { useDucky } from "../lib/ducky.ts";
import { useKept } from "../lib/forms.ts";
import { emptyLabel } from "../../shared/state/labels.ts";
import { type Popup } from "../lib/popup.ts";
import { age, projectProblem, toolsOf } from "../../shared/state/work.ts";

export type ChatStep = "give" | "start" | "link" | "unlink";

type Props = {
  project: DuckyProject;
  // The teammate whose conversation it is. Absent for the one without a teammate.
  botId?: string;
  // Absent to say why Ducky opens nothing, and to offer a start, a link and a name.
  step?: ChatStep;
};

type StepProps = {
  project: DuckyProject;
  bot?: Bot;
  // The conversation that the step changes, as it was when the step opened.
  earlier?: CurrentChat;
};

function Chat({ project, botId, step }: Props) {
  const { data, close, show } = useDucky();
  // Also when it was deleted since, or a link would have no teammate.
  const bot = data.bots?.find((b) => b.id === botId);
  const conversation = conversationsOf(data, project).find(
    (c) => c.botId === botId,
  );
  const { chat, left, misnamed } = conversation ?? {};
  const [earlier, setEarlier] = useState(chat);
  const off = useOff(onChat(project.id, botId));
  // Each step is a form of its own.
  function choose(next: ChatStep) {
    setEarlier(chat);
    show({ kind: "chat", project, botId, step: next });
  }
  const props = { project, bot, earlier };
  if (step === "start") return <Start {...props} />;
  if (step === "link") return <LinkOne {...props} />;
  if (step === "give")
    return earlier?.agent ? (
      <Give project={project} agent={earlier.agent} replaces={earlier.id} />
    ) : null;
  if (step === "unlink")
    return earlier ? <Unlink {...props} earlier={earlier} /> : null;
  // Another conversation helps only when this one is lost.
  const lost = !chat || ["gone", "unconfirmed"].includes(chat.state.kind);
  const leads = talkOf(bot) === leadJob;
  const problem = leadProblem(data, project, bot);
  const offers = !left && !problem && lost;
  return (
    <>
      <Dialog.Title className="bot-title">
        {bot && <BotPicture picture={bot.picture} />}
        {nameOfChat(bot)}
      </Dialog.Title>
      <Place project={project} />
      <FormNote />
      <p className="wrap-anywhere empty:hidden">
        {chat
          ? (chat.problem ??
            // The owner is here for the name.
            (misnamed ? null : "Ducky can open this conversation again."))
          : bot
            ? `This teammate has no conversation in this project. Once it has one, one click opens it in ${toolNames("or")}.`
            : `One conversation with an AI teammate, for ideas and questions that are not about a single task. It stays in ${toolNames("or")}, and this button opens it.`}
      </p>
      <ChatName project={project} conversation={conversation} />
      {left && <p>{leftNote[left]}</p>}
      {!left && problem && <p>{problem}</p>}
      {offers && leads && <p>{onlyStarted}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {offers ? (
          <>
            {!leads && (
              <ActButton
                className="secondary"
                off={off}
                onClick={() => choose("link")}
              >
                <Link />
                Link an existing one
              </ActButton>
            )}
            <ActButton
              className="primary"
              off={off}
              onClick={() => choose("start")}
            >
              <MessagesSquare />
              Start a conversation
            </ActButton>
          </>
        ) : (
          <>
            {left && chat && (
              <ActButton
                className="secondary"
                off={off}
                onClick={() => choose("unlink")}
              >
                <Unlink2 />
                Unlink
              </ActButton>
            )}
            <button className="secondary" onClick={close}>
              Close
            </button>
          </>
        )}
      </div>
      <Reason>{off}</Reason>
    </>
  );
}

const leftNote = {
  Deleted:
    "This teammate was deleted, so you can only unlink its conversation.",
  "Another kind":
    "This bot is of another kind now, so you can only unlink its conversation.",
};

// Where a step works, and for whom unless its form shows it.
export const Place = ({
  project,
  bot,
}: {
  project: DuckyProject;
  bot?: Bot;
}) => (
  <>
    <small>
      {project.name} · {pathOf(homeOf(project.repository))} ·{" "}
      {demoMode ? "Simulation" : "Main folder"}
    </small>
    {bot && (
      <p>
        <BotTag bot={bot} />
      </p>
    )}
  </>
);

export const Failure = ({ children }: { children?: string | null }) =>
  children ? (
    <p role="alert" className="failed">
      {children}
    </p>
  ) : null;

// The teammates that can get a conversation, as long as the step is open. The answer to
// its request must not change them.
function useOffered({ project, bot }: StepProps) {
  const { data } = useDucky();
  const [taken] = useState(() =>
    bot ? [] : conversationsOf(data, project).map((c) => c.chat && c.botId),
  );
  const team = botsOf(data.bots, project.sourceId).filter(
    (b) => talkOf(b) === (talkOf(bot) ?? chatJob),
  );
  return {
    offered: team.filter((b) =>
      bot ? b.id === bot.id : !taken.includes(b.id),
    ),
    // Why there is none.
    reason: team.length
      ? "Each teammate has a conversation in this project."
      : missingBot([chatJob]),
  };
}

// The form of a step, which stays as it is while the owner creates a teammate.
function WithNewBot({
  project,
  saved,
  children,
}: {
  project: DuckyProject;
  saved: (bot: Bot) => void;
  children: (create: () => void) => ReactNode;
}) {
  const [creating, setCreating] = useState(false);
  return (
    <>
      {creating && (
        <>
          <h2>New bot</h2>
          <BotForm
            project={project}
            kinds={["assistant"]}
            saved={(created) => {
              setCreating(false);
              saved(created);
            }}
            cancel={() => setCreating(false)}
          />
        </>
      )}
      <div hidden={creating}>{children(() => setCreating(true))}</div>
    </>
  );
}

// An idea that the owner writes in the form, in place of a first question.
export type Idea = {
  words: string;
  write: (words: string) => void;
  // Once an agent has them.
  forget: () => void;
  // The choice between several, in place of the only one that the form offers.
  teammates?: ReactNode;
};

export const IdeaField = ({ words, write }: Pick<Idea, "words" | "write">) => (
  <label>
    Your idea
    <textarea
      data-first
      placeholder="A few words are enough…"
      value={words}
      maxLength={ideaLimit}
      onChange={(e) => write(e.target.value)}
    />
  </label>
);

export const PromptPreview = ({ prompt }: { prompt: string }) => (
  <details>
    <summary>
      Prompt preview <code>{prompt.length} characters</code>
    </summary>
    <pre>{prompt || "Choose a teammate to preview the prompt."}</pre>
  </details>
);

export function Start({
  project,
  bot: only,
  earlier,
  idea,
}: StepProps & { idea?: Idea }) {
  const { close, data, finish } = useDucky();
  const { id: projectId, sourceId } = project;
  const lost = useLost();
  // A retry must never start a second conversation.
  const [id] = useKept("id", () => crypto.randomUUID(), { text: true });
  const [written, setQuestion] = useKept("question", "", { text: true });
  const question = idea ? askIdea(idea.words) : written;
  const { offered, reason } = useOffered({ project, bot: only });
  const chosen = useBotChoice({
    // The form of an idea has one for each teammate.
    name: "bot" + (only ? " " + only.id : ""),
    sourceId,
    place: { project: sourceId, computer: runsOnOf(data, sourceId) },
    tools: toolsOf(data, sourceId, project),
    initial: offered.length === 1 ? offered[0] : undefined,
  });
  const { bot, picked, choice } = chosen;
  const { off, act } = useChatChange(
    onChat(projectId, bot?.id),
    idea
      ? { kind: "idea", project }
      : { kind: "chat", project, botId: only?.id, step: "start" },
  );
  // It works in the main folder, so there is no worktree to choose.
  const worktree = useWorktree({
    orchestrator: choice.value.orchestrator,
    ...{ offered: false, ready: false, separate: false },
  });
  const prompt = bot
    ? chatPrompt(
        project,
        { bot, instructions: question },
        canCreateIssues(project, picked),
        talkOf(picked),
      )
    : "";
  const problem = projectProblem(project, data);
  const ready =
    !!bot &&
    !problem &&
    !chosen.stale &&
    !choice.blocked &&
    (!idea || !!idea.words.trim()) &&
    prompt.length <= promptLimit.chat;
  return (
    <WithNewBot project={project} saved={chosen.pick}>
      {(create) => (
        <>
          <Dialog.Title>
            {idea ? "New task from an idea" : "Start a conversation"}
          </Dialog.Title>
          <Place project={project} />
          <FormNote />
          {idea && (
            <p>
              This starts a conversation with your Assistant. You answer its
              questions there, in {toolNames("or")}.
            </p>
          )}
          <p>
            It works in the main folder of the project, without a new worktree
            or branch. Its prompt says to change nothing there, but Ducky cannot
            block an edit.
          </p>
          {talkOf(only) === leadJob && (
            <p>
              Ducky gives it an address and a key, only to read the state of
              this project and to propose a plan. The prompt preview shows where
              they go.
            </p>
          )}
          {earlier && <p>{leftBehind(earlier)}</p>}
          <fieldset disabled={!!lost}>
            {idea?.teammates || (
              <Cards legend="Teammate" cards={botCards(chosen, offered)}>
                {!offered.length && !only && (
                  <CreateCard reason={reason} create={create} />
                )}
              </Cards>
            )}
            <BotAlert choice={chosen} offered={offered} />
            {idea ? (
              <IdeaField {...idea} />
            ) : (
              <>
                <label>
                  First question (optional)
                  <textarea
                    placeholder="Ask something about the project…"
                    value={question}
                    maxLength={instructionLimit.project}
                    onChange={(e) => setQuestion(e.target.value)}
                  />
                </label>
                <small className="mb-3">
                  Without one, the teammate says that it is ready, and waits.
                </small>
              </>
            )}
            {picked && (
              <LaunchDetails
                bot={chosen}
                choice={choice}
                worktree={worktree}
                postable={false}
                needs={choice.problem || undefined}
              />
            )}
            <TooLong length={prompt.length} limit={promptLimit.chat} />
            <PromptPreview prompt={prompt} />
          </fieldset>
          {problem === agentsOff ? (
            <Reason projectId={projectId}>{problem}</Reason>
          ) : (
            <Failure>{problem}</Failure>
          )}
          {lost && <p>Try again here. This does not start a second one.</p>}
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
                  ? act(lost.request, lost.title, idea?.forget)
                  : ready &&
                    act(
                      {
                        ...choice.value,
                        type: "start",
                        id,
                        projectId,
                        replaces: earlier?.id,
                        bot,
                        instructions: question,
                        prompt,
                      },
                      nameOfChat(picked),
                      idea?.forget,
                    );
                if (accepted) finish();
              }}
            >
              <MessagesSquare />
              {lost ? "Try again" : "Start conversation"}
            </ActButton>
          </div>
          <Reason>{off}</Reason>
        </>
      )}
    </WithNewBot>
  );
}

function LinkOne({ project, bot, earlier }: StepProps) {
  const { close, data, finish } = useDucky();
  // Each choice is another request, which a retry repeats.
  const [picked, setPicked] = useKept("picked", { id: "", agentId: "" });
  const { off, act } = useChatChange(
    onChat(project.id, bot?.id, picked.agentId),
    { kind: "chat", project, botId: bot?.id, step: "link" },
  );
  const homes = rootsOf(data, project.sourceId);
  const agents = data.agents
    .filter((a) => a.workspace && homes.includes(a.workspace.id))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  // Why this one cannot be linked.
  function refusal({ id, chat, orchestrator, talk }: Agent) {
    if (talk) return "Conversation of a task";
    if (!chat) return agentProblem({ id, orchestrator }, data);
    if (chat !== project.id) {
      const other = data.projects?.find((p) => p.id === chat);
      return `Conversation of ${other?.name ?? "another project"}`;
    }
    if (id === earlier?.agentId) return "Already linked";
    const { bot } =
      conversationsOf(data, project).find((c) => c.chat?.agentId === id) ?? {};
    return bot
      ? "Conversation of " + bot.name
      : "Project chat. Its menu can give it a teammate";
  }
  const usable = agents.some((a) => a.id === picked.agentId && !refusal(a));
  return (
    <>
      <Dialog.Title>Link a conversation</Dialog.Title>
      <Place project={project} bot={bot} />
      <FormNote />
      {earlier && <p>{leftBehind(earlier)}</p>}
      <fieldset>
        <legend>Conversations in the main folder of this project</legend>
        <div className="panel chat-list">
          {agents.map((agent) => {
            const reason = refusal(agent);
            return (
              <label key={agent.id} className="row select-project">
                <input
                  type="radio"
                  name="conversation"
                  disabled={!!reason}
                  checked={agent.id === picked.agentId}
                  onChange={() =>
                    setPicked({ id: crypto.randomUUID(), agentId: agent.id })
                  }
                />
                <span>
                  <b>{agent.title}</b>
                  <small>
                    {orchestratorNames[agent.orchestrator]}
                    {reason && " · " + reason}
                  </small>
                </span>
                <code>
                  <span className="sr-only">Last activity </span>
                  {age(agent.updatedAt)}
                </code>
              </label>
            );
          })}
          {!agents.length && (
            <Empty>
              {emptyLabel(
                toolNames("and") + " list no conversation there.",
                data,
                ...orchestratorId.options,
              )}
            </Empty>
          )}
        </div>
        <Rules project={project} bot={bot} />
        <div className="flex justify-end gap-2">
          <button className="secondary" onClick={close}>
            Cancel
          </button>
          <ActButton
            className="primary"
            disabled={!usable}
            off={off}
            onClick={() => {
              const accepted = act(
                {
                  ...picked,
                  type: "link",
                  projectId: project.id,
                  replaces: earlier?.id,
                  botId: bot?.id,
                },
                nameOfChat(bot),
              );
              if (accepted) finish();
            }}
          >
            <Link />
            Link conversation
          </ActButton>
        </div>
        <Reason>{off}</Reason>
      </fieldset>
    </>
  );
}

// A link of the same conversation, now with a teammate.
function Give({
  project,
  agent,
  replaces,
}: {
  project: DuckyProject;
  agent: Agent;
  replaces: string;
}) {
  const { close, finish } = useDucky();
  const { offered, reason } = useOffered({ project });
  // Each choice is another request, which a retry repeats.
  const choose = (botId?: string) => ({ id: crypto.randomUUID(), botId });
  const [picked, setPicked] = useKept(
    "picked",
    () => choose(offered.length === 1 ? offered[0].id : undefined),
    { once: true },
  );
  const bot = offered.find((b) => b.id === picked.botId);
  const { off, act } = useChatChange(
    // It has no teammate until then.
    [
      ...onChat(project.id, undefined, agent.id),
      ...onChat(project.id, bot?.id),
    ],
    { kind: "chat", project, step: "give" },
  );
  return (
    <WithNewBot project={project} saved={({ id }) => setPicked(choose(id))}>
      {(create) => (
        <>
          <Dialog.Title>Give it a teammate</Dialog.Title>
          <Place project={project} />
          <FormNote />
          <p className="wrap-anywhere">{agent.title}</p>
          <p>
            In Ducky, the conversation gets the name and the picture of the
            teammate. It keeps its model and its account.
          </p>
          <fieldset>
            <Cards
              legend="Teammate"
              cards={offered.map((b) =>
                botCard(b, b.id === picked.botId, () =>
                  setPicked(choose(b.id)),
                ),
              )}
            >
              {!offered.length && (
                <CreateCard reason={reason} create={create} />
              )}
            </Cards>
            {bot && <Rules project={project} bot={bot} />}
            <div className="mt-4 flex justify-end gap-2">
              <button className="secondary" onClick={close}>
                Cancel
              </button>
              <ActButton
                className="primary"
                disabled={!bot}
                off={off}
                onClick={() => {
                  const accepted = act(
                    {
                      ...picked,
                      type: "link",
                      projectId: project.id,
                      replaces,
                      agentId: agent.id,
                    },
                    nameOfChat(bot),
                  );
                  if (accepted) finish();
                }}
              >
                <UserPlus />
                Give teammate
              </ActButton>
            </div>
            <Reason>{off}</Reason>
          </fieldset>
        </>
      )}
    </WithNewBot>
  );
}

// What a conversation that Ducky did not start does not know.
function Rules({ project, bot }: { project: DuckyProject; bot?: Bot }) {
  const rules = [
    chatRules(project, canCreateIssues(project, bot)),
    bot?.instructions.trim(),
  ]
    .filter(Boolean)
    .join("\n");
  const copy = useCopy("Rules copied");
  return (
    <>
      <p>
        Ducky sends no message to a conversation when you link it. The rules
        below were not given to it. Copy them, then send them there yourself.
      </p>
      <details>
        <summary>
          {bot
            ? `Rules and instructions of ${bot.name}`
            : "Rules of a project chat"}
        </summary>
        <pre>{rules}</pre>
      </details>
      <button className="secondary mb-4" onClick={() => copy(rules)}>
        <Copy />
        Copy the rules
      </button>
    </>
  );
}

function Unlink({
  project,
  bot,
  earlier,
}: StepProps & { earlier: CurrentChat }) {
  const { close, finish } = useDucky();
  const botId = earlier.botId;
  const { off, act } = useChatChange(
    onChat(project.id, botId, earlier.agent?.id),
    { kind: "chat", project, botId, step: "unlink" },
  );
  return (
    <>
      <Dialog.Title>Unlink this conversation?</Dialog.Title>
      <Place project={project} bot={bot} />
      <FormNote />
      {earlier.agent && <p className="wrap-anywhere">{earlier.agent.title}</p>}
      <p>
        {leftBehind(earlier, "This")}{" "}
        {earlier.agent && "In Ducky, it becomes an agent like the others."}
      </p>
      <div className="flex justify-end gap-2">
        <button className="secondary" onClick={close}>
          Cancel
        </button>
        <ActButton
          className="primary"
          off={off}
          onClick={() => {
            const accepted = act(
              { type: "unlink", id: earlier.id, projectId: project.id },
              nameOfChat(bot),
            );
            if (accepted) finish();
          }}
        >
          Unlink
        </ActButton>
      </div>
      <Reason>{off}</Reason>
    </>
  );
}

// `renew` for a dialog of a project. One that is gone stays as it was.
export const withProject = <P extends { project: DuckyProject }>(
  props: P,
  { projects }: Snapshot,
): P => ({
  ...props,
  project: projects?.find((p) => p.id === props.project.id) ?? props.project,
});

export const chat: Popup<Props> = {
  form: ({ project, botId = "", step = "" }) =>
    `chat:${project.id}:${botId}:${step}`,
  renew: withProject,
  className: "project-form launch-form",
  Content: Chat,
};
