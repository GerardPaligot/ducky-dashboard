import { Dialog } from "@base-ui/react/dialog";
import { useMutation } from "@tanstack/react-query";
import { Copy, Link, MessagesSquare } from "lucide-react";
import { useState } from "react";
import { botsOf } from "../../shared/bots.ts";
import {
  canCreateIssues,
  chatJob,
  chatPrompt,
  chatRules,
} from "../../shared/chat.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { instructionLimit, promptLimit } from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import {
  BotAlert,
  botCards,
  missingBot,
  useBotChoice,
} from "../components/BotChoice.tsx";
import { BotForm } from "../components/BotForm.tsx";
import { Cards, CreateCard } from "../components/Cards.tsx";
import { LaunchDetails, useWorktree } from "../components/LaunchDetails.tsx";
import { TooLong } from "../components/TooLong.tsx";
import { Empty } from "../components/ui.tsx";
import {
  chatOf,
  leftBehind,
  useChatChange,
  type CurrentChat,
} from "../lib/chats.ts";
import { demoMode } from "../lib/connection.ts";
import { useDucky } from "../lib/ducky.ts";
import { emptyLabel } from "../lib/labels.ts";
import { type Popup } from "../lib/popup.ts";
import { age, projectProblem, toolProblem, toolsOf } from "../lib/work.ts";

export type ChatStep = "start" | "link" | "unlink";

type Props = {
  project: DuckyProject;
  // Absent to say why Ducky opens nothing, and to offer the first two.
  step?: ChatStep;
};

type StepProps = {
  project: DuckyProject;
  // The conversation that the step replaces, as it was when the step opened.
  earlier?: CurrentChat;
};

function Chat({ project, step: asked }: Props) {
  const { data, close } = useDucky();
  const current = chatOf(data, project.id);
  const [step, setStep] = useState(asked);
  const [earlier, setEarlier] = useState(current);
  function choose(next: ChatStep) {
    setEarlier(current);
    setStep(next);
  }
  if (step === "start") return <Start project={project} earlier={earlier} />;
  if (step === "link") return <LinkOne project={project} earlier={earlier} />;
  if (step === "unlink")
    return earlier ? <Unlink project={project} earlier={earlier} /> : null;
  // Another conversation helps only when this one is lost.
  const offers =
    !current || ["gone", "unconfirmed"].includes(current.state.kind);
  return (
    <>
      <Dialog.Title>Project chat</Dialog.Title>
      <Place project={project} />
      <p className="wrap-anywhere">
        {!current
          ? "One conversation with an AI teammate, for ideas and questions that are not about a single task. It stays in Paseo or Orca, and this button opens it."
          : (current.problem ?? "Ducky can open this conversation again.")}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        {offers ? (
          <>
            <button className="secondary" onClick={() => choose("link")}>
              <Link />
              Link an existing one
            </button>
            <button className="primary" onClick={() => choose("start")}>
              <MessagesSquare />
              Start a conversation
            </button>
          </>
        ) : (
          <button className="secondary" onClick={close}>
            Close
          </button>
        )}
      </div>
    </>
  );
}

const Place = ({ project }: { project: DuckyProject }) => (
  <small>
    {project.name} · {project.repository} ·{" "}
    {demoMode ? "Simulation" : "Main folder"}
  </small>
);

const Failure = ({ children }: { children?: string | null }) =>
  children ? (
    <p role="alert" className="failed">
      {children}
    </p>
  ) : null;

function Start({ project, earlier }: StepProps) {
  const { close, data } = useDucky();
  const { id: projectId, sourceId } = project;
  const { busy, error, lost, act } = useChatChange();
  // A retry must never start a second conversation.
  const [id] = useState(() => crypto.randomUUID());
  const [creating, setCreating] = useState(false);
  const [question, setQuestion] = useState("");
  const offered = botsOf(data.bots, sourceId).filter((b) => b.job === chatJob);
  const chosen = useBotChoice({
    sourceId,
    place: { project: sourceId },
    tools: toolsOf(data, sourceId),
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
      )
    : "";
  const problem = projectProblem(project, data);
  const ready =
    !!bot &&
    !problem &&
    !chosen.stale &&
    !choice.blocked &&
    prompt.length <= promptLimit.project;
  return (
    <>
      {creating && (
        <>
          <h2>New bot</h2>
          <BotForm
            project={project}
            job={chatJob}
            jobs={[chatJob]}
            saved={(created) => {
              setCreating(false);
              chosen.pick(created);
            }}
            cancel={() => setCreating(false)}
          />
        </>
      )}
      <div hidden={creating}>
        <Dialog.Title>Start a conversation</Dialog.Title>
        <Place project={project} />
        <p>
          It works in the main folder of the project, without a new worktree or
          branch. Its prompt says to change nothing there, but Ducky cannot
          block an edit.
        </p>
        {earlier && <p>{leftBehind(earlier)}</p>}
        <fieldset disabled={busy || !!lost}>
          <Cards legend="Teammate" cards={botCards(chosen, offered)}>
            {!offered.length && (
              <CreateCard
                reason={missingBot(chatJob)}
                create={() => setCreating(true)}
              />
            )}
          </Cards>
          <BotAlert choice={chosen} offered={offered} />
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
          {picked && (
            <LaunchDetails
              bot={chosen}
              choice={choice}
              worktree={worktree}
              postable={false}
              needs={choice.problem || undefined}
            />
          )}
          <TooLong length={prompt.length} limit={promptLimit.project} />
          <details>
            <summary>
              Prompt preview <code>{prompt.length} characters</code>
            </summary>
            <pre>{prompt || "Choose a teammate to preview the prompt."}</pre>
          </details>
        </fieldset>
        <Failure>
          {problem ??
            (lost
              ? `${error} Try again here. This does not start a second one.`
              : error)}
        </Failure>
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
      </div>
    </>
  );
}

function LinkOne({ project, earlier }: StepProps) {
  const { close, data } = useDucky();
  const { busy, error, act } = useChatChange();
  // Each choice is another request, which a retry repeats.
  const [picked, setPicked] = useState({ id: "", agentId: "" });
  const agents = data.agents
    .filter((a) => a.workspace?.id === project.sourceId)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  // Why this one cannot be linked.
  function refusal({ chat, orchestrator }: Agent) {
    if (!chat) return toolProblem(orchestrator, data);
    if (chat === project.id) return "Already linked";
    const other = data.projects?.find((p) => p.id === chat);
    return `Project chat of ${other?.name ?? "another project"}`;
  }
  const usable = agents.some((a) => a.id === picked.agentId && !refusal(a));
  return (
    <>
      <Dialog.Title>Link a conversation</Dialog.Title>
      <Place project={project} />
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
                "Paseo and Orca list no conversation there.",
                data,
                "paseo",
                "orca",
              )}
            </Empty>
          )}
        </div>
        <Rules project={project} />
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

// What a conversation that Ducky did not start does not know.
function Rules({ project }: { project: DuckyProject }) {
  const { notify, report } = useDucky();
  const rules = chatRules(project);
  const copying = useMutation({
    mutationFn: () => navigator.clipboard.writeText(rules),
    onSuccess: () => report("Rules copied"),
    onError: () => notify("This browser did not allow the copy.", true),
  });
  return (
    <>
      <p>
        Ducky sends no message to a conversation that you link. The rules below
        were not given to it. Copy them, then send them there yourself.
      </p>
      <details>
        <summary>Rules of a project chat</summary>
        <pre>{rules}</pre>
      </details>
      <button className="secondary mb-4" onClick={() => copying.mutate()}>
        <Copy />
        Copy the rules
      </button>
    </>
  );
}

function Unlink({ project, earlier }: Required<StepProps>) {
  const { close } = useDucky();
  const { busy, error, act } = useChatChange();
  return (
    <>
      <Dialog.Title>Unlink this conversation?</Dialog.Title>
      <Place project={project} />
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
