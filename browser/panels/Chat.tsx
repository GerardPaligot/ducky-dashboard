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
import { LaunchDetails, useWorktree } from "../components/LaunchDetails.tsx";
import { TooLong } from "../components/TooLong.tsx";
import { Empty, Reason } from "../components/ui.tsx";
import {
  conversationsOf,
  leadProblem,
  leftBehind,
  onlyStarted,
  useChatChange,
  type CurrentChat,
} from "../lib/chats.ts";
import { demoMode } from "../lib/connection.ts";
import { useCopy } from "../lib/copy.ts";
import { useDucky } from "../lib/ducky.ts";
import { emptyLabel } from "../lib/labels.ts";
import { type Popup } from "../lib/popup.ts";
import { age, projectProblem, toolProblem, toolsOf } from "../lib/work.ts";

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

function Chat({ project, botId, step: asked }: Props) {
  const { data, close } = useDucky();
  // Also when it was deleted since, or a link would have no teammate.
  const bot = data.bots?.find((b) => b.id === botId);
  const conversation = conversationsOf(data, project).find(
    (c) => c.botId === botId,
  );
  const { chat, left, misnamed } = conversation ?? {};
  const [step, setStep] = useState(asked);
  const [earlier, setEarlier] = useState(chat);
  function choose(next: ChatStep) {
    setEarlier(chat);
    setStep(next);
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
        {bot?.name ?? "Project chat"}
      </Dialog.Title>
      <Place project={project} />
      <p className="wrap-anywhere empty:hidden">
        {chat
          ? (chat.problem ??
            // The owner is here for the name.
            (misnamed ? null : "Ducky can open this conversation again."))
          : bot
            ? `This teammate has no conversation in this project. Once it has one, one click opens it in ${toolNames("or")}.`
            : `One conversation with an AI teammate, for ideas and questions that are not about a single task. It stays in ${toolNames("or")}, and this button opens it.`}
      </p>
      <ChatName conversation={conversation} />
      {left && <p>{leftNote[left]}</p>}
      {!left && problem && <p>{problem}</p>}
      {offers && leads && <p>{onlyStarted}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {offers ? (
          <>
            {!leads && (
              <button className="secondary" onClick={() => choose("link")}>
                <Link />
                Link an existing one
              </button>
            )}
            <button className="primary" onClick={() => choose("start")}>
              <MessagesSquare />
              Start a conversation
            </button>
          </>
        ) : (
          <>
            {left && chat && (
              <button className="secondary" onClick={() => choose("unlink")}>
                <Unlink2 />
                Unlink
              </button>
            )}
            <button className="secondary" onClick={close}>
              Close
            </button>
          </>
        )}
      </div>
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
      {project.name} · {homeOf(project.repository)} ·{" "}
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
  const { close, data } = useDucky();
  const { id: projectId, sourceId } = project;
  const { busy, error, lost, act } = useChatChange(undefined, idea?.forget);
  // A retry must never start a second conversation.
  const [id] = useState(() => crypto.randomUUID());
  const [written, setQuestion] = useState("");
  const question = idea ? askIdea(idea.words) : written;
  const { offered, reason } = useOffered({ project, bot: only });
  const chosen = useBotChoice({
    sourceId,
    place: { project: sourceId },
    tools: toolsOf(data, sourceId, project),
    initial: offered.length === 1 ? offered[0] : undefined,
  });
  const { bot, picked, choice } = chosen;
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
          <fieldset disabled={busy || !!lost}>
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
            <Failure>
              {problem ??
                (lost
                  ? `${error} Try again here. This does not start a second one.`
                  : error)}
            </Failure>
          )}
          <div className="flex justify-end gap-2">
            <button className="secondary" disabled={busy} onClick={close}>
              Cancel
            </button>
            <button
              className="primary"
              disabled={busy || (!lost && !ready)}
              onClick={() => {
                if (lost) act(lost);
                else if (ready)
                  act({
                    ...choice.value,
                    type: "start",
                    id,
                    projectId,
                    replaces: earlier?.id,
                    bot,
                    instructions: question,
                    prompt,
                  });
              }}
            >
              <MessagesSquare />
              {busy ? "Starting…" : lost ? "Try again" : "Start conversation"}
            </button>
          </div>
        </>
      )}
    </WithNewBot>
  );
}

function LinkOne({ project, bot, earlier }: StepProps) {
  const { close, data } = useDucky();
  const { busy, error, act } = useChatChange();
  // Each choice is another request, which a retry repeats.
  const [picked, setPicked] = useState({ id: "", agentId: "" });
  const agents = data.agents
    .filter((a) => a.workspace?.id === project.sourceId)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  // Why this one cannot be linked.
  function refusal({ id, chat, orchestrator, talk }: Agent) {
    if (talk) return "Conversation of a task";
    if (!chat) return toolProblem(orchestrator, data);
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
      {earlier && <p>{leftBehind(earlier)}</p>}
      <fieldset disabled={busy}>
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
        <Failure>{error}</Failure>
        <div className="flex justify-end gap-2">
          <button className="secondary" onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!usable}
            onClick={() =>
              act({
                ...picked,
                type: "link",
                projectId: project.id,
                replaces: earlier?.id,
                botId: bot?.id,
              })
            }
          >
            <Link />
            {busy ? "Linking…" : "Link conversation"}
          </button>
        </div>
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
  const { close } = useDucky();
  const { busy, error, act } = useChatChange();
  const { offered, reason } = useOffered({ project });
  // Each choice is another request, which a retry repeats.
  const choose = (botId?: string) => ({ id: crypto.randomUUID(), botId });
  const [picked, setPicked] = useState(() =>
    choose(offered.length === 1 ? offered[0].id : undefined),
  );
  const bot = offered.find((b) => b.id === picked.botId);
  return (
    <WithNewBot project={project} saved={({ id }) => setPicked(choose(id))}>
      {(create) => (
        <>
          <Dialog.Title>Give it a teammate</Dialog.Title>
          <Place project={project} />
          <p className="wrap-anywhere">{agent.title}</p>
          <p>
            In Ducky, the conversation gets the name and the picture of the
            teammate. It keeps its model and its account.
          </p>
          <fieldset disabled={busy}>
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
            <Failure>{error}</Failure>
            <div className="mt-4 flex justify-end gap-2">
              <button className="secondary" onClick={close}>
                Cancel
              </button>
              <button
                className="primary"
                disabled={!bot}
                onClick={() =>
                  act({
                    ...picked,
                    type: "link",
                    projectId: project.id,
                    replaces,
                    agentId: agent.id,
                  })
                }
              >
                <UserPlus />
                {busy ? "Saving…" : "Give teammate"}
              </button>
            </div>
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
  const { close } = useDucky();
  const { busy, error, act } = useChatChange();
  return (
    <>
      <Dialog.Title>Unlink this conversation?</Dialog.Title>
      <Place project={project} bot={bot} />
      {earlier.agent && <p className="wrap-anywhere">{earlier.agent.title}</p>}
      <p>
        {leftBehind(earlier, "This")}{" "}
        {earlier.agent && "In Ducky, it becomes an agent like the others."}
      </p>
      <Failure>{error}</Failure>
      <div className="flex justify-end gap-2">
        <button className="secondary" disabled={busy} onClick={close}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy}
          onClick={() =>
            act({ type: "unlink", id: earlier.id, projectId: project.id })
          }
        >
          {busy ? "Unlinking…" : "Unlink"}
        </button>
      </div>
    </>
  );
}

export const chat: Popup<Props> = {
  className: "project-form launch-form",
  Content: Chat,
};
