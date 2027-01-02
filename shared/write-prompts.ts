// Writes the prompts of what the owner chose in a form, and the request that sends them. Only
// the service runs it, and the demo in its place: the page shows the answer, and sends it back.
import { repositoryOf } from "./links.ts";
import {
  canCreateIssues,
  chatJob,
  chatMessage,
  chatPrompt,
  chatRules,
  talkOf,
} from "./chat.ts";
import { askProposal } from "./discuss.ts";
import { askIdea } from "./ideas.ts";
import { globalPrompt } from "./launch.ts";
import { publishPrompt } from "./publish.ts";
import { type ChatAsk, type ChatStart } from "./schema/chats.ts";
import { promptLimit } from "./schema/launch.ts";
import { type PromptsRequest } from "./schema/prompts.ts";
import { type PublishRequest } from "./schema/publish.ts";
import { type PR } from "./schema/pulls.ts";
import { type Action } from "./schema/runs.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type Task } from "./schema/tasks.ts";
import { type StartCall, teamFor, writeStart } from "./start-build.ts";
import { promptsOf, type Prompt } from "./start-prompts.ts";
import { firstWords } from "./state/first-words.ts";
import { toTask } from "./written.ts";

type Of<Kind> = Extract<PromptsRequest, { kind: Kind }>;

// What the writer asks about what the owner chose.
export type PromptReads = {
  // Every project, and what one of them shows.
  overview: () => Promise<Snapshot>;
  project: (id: string, overview: Snapshot) => Promise<Snapshot>;
  // The ones that no list of the project has.
  task: (id: string, task: string) => Promise<Task | undefined>;
  pull: (id: string, number: number) => Promise<PR | undefined>;
  base: (id: string) => Promise<string>;
  // The project with the accepted rules, principles or cleanup that the launch writes.
  accepted: (
    view: Snapshot,
    launch: Of<"start">["launch"],
  ) => Promise<Snapshot>;
};

// What the click sends, with the name of its kind in the page.
export type PromptCall =
  | StartCall
  | { kind: "action"; request: Extract<Action, { type: "start" }> }
  | { kind: "publish"; request: PublishRequest }
  | { kind: "chat"; request: ChatAsk | ChatStart };

// Without a call, the owner sends it themselves.
export type Written = { prompts: Prompt[]; call?: PromptCall };

const gone = { problem: "This project is not in Ducky any more." };

async function writeLaunch(
  { kind: _, written, ...asked }: Of<"start">,
  reads: PromptReads,
): Promise<Written | { problem: string }> {
  const { launch } = asked;
  const overview = await reads.overview();
  const project = overview.projects?.find((p) => p.id === launch.projectId);
  if (!project) return gone;
  const { id, sourceId } = project;
  const seen = await reads.project(id, overview);
  const view = launch.lessons ? await reads.accepted(seen, launch) : seen;
  const { prNumber, taskId } = launch;
  const listed = view.tasks.find((t) => t.id === taskId);
  const task = written
    ? toTask({ ...written, sourceId })
    : (listed ?? (taskId ? await reads.task(id, taskId) : undefined));
  const isHere = (p: PR) =>
    p.number === prNumber &&
    repositoryOf(p.url) === project.repository.toLowerCase();
  const pr = prNumber
    ? (view.prs.find(isHere) ?? (await reads.pull(id, prNumber)))
    : undefined;
  const { isReady, call, prompts } = writeStart(asked, {
    ...{ overview, project, task },
    prs: pr ? [pr] : [],
    view: task
      ? { ...view, tasks: [...view.tasks.filter((t) => t !== listed), task] }
      : view,
    base: teamFor(asked, { overview, project })
      ? await reads.base(id)
      : undefined,
  });
  // The form offers the bots of its last answer, so it can miss a new one.
  return isReady
    ? { prompts, call }
    : { problem: "The team of this project changed. Ducky checks it again." };
}

function writeRun({ computer, request }: Of<"run">): Written {
  const prompt = globalPrompt(request, computer, request.sourceId);
  return {
    prompts: promptsOf(prompt, promptLimit.global),
    call: { kind: "action", request: { ...request, prompt } },
  };
}

async function writePublish(
  { request }: Of<"publish">,
  reads: PromptReads,
): Promise<Written | { problem: string }> {
  const { agents } = await reads.overview();
  const unsent = agents.find((a) => a.id === request.agentId)?.unsent;
  if (!unsent)
    return { problem: "This agent has no work to send now. Check the agent." };
  const prompt = publishPrompt(unsent, request.draft);
  return {
    prompts: promptsOf(prompt, promptLimit.project),
    call: { kind: "publish", request: { ...request, prompt } },
  };
}

async function writeChat(
  { request, words }: Of<"chat">,
  reads: PromptReads,
): Promise<Written | { problem: string }> {
  const { bots, chats, projects } = await reads.overview();
  const project = projects?.find((p) => p.id === request.projectId);
  if (!project) return gone;
  const botId =
    request.type === "start"
      ? request.bot.id
      : chats?.find((c) => c.id === request.chat)?.botId;
  const bot = bots?.find((b) => b.id === botId);
  if (!bot)
    return {
      problem:
        "This conversation changed. Close this form, then open it again.",
    };
  const instructions =
    typeof words === "string"
      ? words
      : "idea" in words
        ? askIdea(words.idea)
        : askProposal(words.about, words.question);
  const createsIssues = canCreateIssues(project, bot);
  const next =
    request.type === "start"
      ? {
          ...{ ...request, instructions },
          prompt: chatPrompt(
            project,
            { bot: request.bot, instructions },
            createsIssues,
            talkOf(bot) ?? chatJob,
          ),
        }
      : {
          ...{ ...request, instructions },
          prompt: chatMessage(project, { bot, instructions }, createsIssues),
        };
  return {
    prompts: promptsOf(next.prompt, promptLimit.chat),
    call: { kind: "chat", request: next },
  };
}

async function writeRules(
  { bot: id, projectId }: Of<"rules">,
  reads: PromptReads,
): Promise<Written | { problem: string }> {
  const { bots, projects } = await reads.overview();
  const project = projects?.find((p) => p.id === projectId);
  if (!project) return gone;
  const bot = bots?.find((b) => b.id === id);
  const rules = [
    chatRules(project, canCreateIssues(project, bot)),
    bot?.instructions.trim(),
  ];
  return {
    prompts: promptsOf(rules.filter(Boolean).join("\n"), promptLimit.chat),
  };
}

export async function writePrompts(
  asked: PromptsRequest,
  reads: PromptReads,
): Promise<Written | { problem: string }> {
  switch (asked.kind) {
    case "start":
      return writeLaunch(asked, reads);
    case "run":
      return writeRun(asked);
    case "publish":
      return writePublish(asked, reads);
    case "chat":
      return writeChat(asked, reads);
    case "first":
      return { prompts: promptsOf(firstWords(asked.pull), promptLimit.global) };
    case "rules":
      return writeRules(asked, reads);
  }
}
