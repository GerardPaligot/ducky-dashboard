// The conversations of a project: with the Chief of Staff for a plan, and with the Assistants.
import { z } from "zod";
import { botsOf } from "../../shared/bots.ts";
import {
  canCreateIssues,
  chatJob,
  chatMessage,
  chatPrompt,
  leadJob,
  noPlans,
  talkOf,
} from "../../shared/chat.ts";
import { notNow } from "../../shared/ideas.ts";
import { projectHash } from "../../shared/page-address.ts";
import { resourceId, text } from "../../shared/schema/basics.ts";
import { type Bot } from "../../shared/schema/bots.ts";
import { type ChatRequest } from "../../shared/schema/chats.ts";
import { words } from "../../shared/schema/checks.ts";
import {
  instructionLimit,
  instructions,
  promptLimit,
} from "../../shared/schema/launch.ts";
import { type DuckyProject } from "../../shared/schema/projects.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { orchestratorNames } from "../../shared/schema/tools.ts";
import { lostOf } from "../../shared/state/chats.ts";
import { projectProblem } from "../../shared/state/work.ts";
import { hasList } from "../../shared/tasks.ts";
import { define } from "../confirmations.ts";
import { type Context } from "../context.ts";
import { startFacts } from "../start-facts.ts";
import { named, taskRef } from "./common.ts";
import { doing, madeDraft, ofProject, wrong, type Made } from "./doing.ts";
import { talking } from "./follow.ts";
import { computerAsked, setupOf } from "./start-setup.ts";
import { launchEnd, ofWork, workOf } from "./work-of.ts";

const path = "/api/chats";

const ofChats = doing<ChatRequest>(path);

type Place = { ducky: Context; project: DuckyProject; overview: Snapshot };

const chatsOf = ({ overview, project }: Omit<Place, "ducky">) =>
  ofProject(overview.chats, project);

const uses = "It uses a part of your subscription.";

// A new conversation with this teammate, in place of one that is gone.
async function startWith(
  { ducky, overview, project }: Place,
  bot: Bot,
  question: string,
  id: string,
): Promise<Made<ChatRequest>> {
  const reads = startFacts(ducky);
  const computer = computerAsked(overview, project, undefined);
  const { line, value } = await setupOf(reads, project, bot, {}, computer);
  const sent = {
    bot: { id: bot.id, instructions: bot.instructions },
    instructions: question,
  };
  const prompt = chatPrompt(
    ...([project, sent, canCreateIssues(project, bot), talkOf(bot)] as const),
  );
  if (prompt.length > promptLimit.chat)
    throw wrong("The text is too long for a conversation. Shorten it.");
  return {
    request: {
      ...{ ...value, type: "start", id, projectId: project.id },
      replaces: chatsOf({ overview, project }).find((c) => c.botId === bot.id)
        ?.id,
      ...{ ...sent, prompt },
    },
    title: `Starts a conversation with ${bot.name}.`,
    lines: [
      `Project: ${project.name}, in its main folder`,
      "Tool: " + line,
      ...(question ? ["Your text: " + question] : []),
      `It changes nothing in the folder. You go on in ${orchestratorNames[value.orchestrator]}. ${uses}`,
    ],
    prompts: [{ name: "First message", text: prompt }],
    ...{ target: `chat ${project.id} ${bot.id}`, done: "Conversation started" },
  };
}

const openOne = (place: Omit<Place, "ducky">, bot: Bot) => {
  const chat = chatsOf(place).find((c) => c.botId === bot.id);
  return chat?.state.kind === "gone" ? undefined : chat;
};

const planInput = z.strictObject({
  text: instructions.trim().min(1).max(instructionLimit.project),
});

export const plan = define<z.infer<typeof planInput>>({
  ...{ name: "plan", command: "plan", values: ["text"], needsCode: true },
  ...{ path, input: planInput },
  about: "Asks the Chief of Staff for a plan, in a new conversation.",
  async draft(ducky, project, { text: question }, id) {
    const overview = await startFacts(ducky).overview();
    const off = projectProblem(project, overview);
    if (off) throw wrong(off);
    if (!hasList(project)) throw wrong(noPlans);
    const place = { ducky, project, overview };
    const leads = botsOf(overview.bots, project.sourceId).filter(
      (b) => talkOf(b) === leadJob,
    );
    const talks = leads.find((b) => openOne(place, b));
    // Its conversation has its own key, so Ducky never writes to it again.
    if (talks) {
      const { orchestrator, ...chat } = openOne(place, talks)!;
      const agent = overview.agents.find((a) => a.id === chat.agentId);
      return {
        page: projectHash(project.id),
        says:
          lostOf({ orchestrator, ...chat }, agent) ??
          `${talks.name} already has a conversation about this project, and Ducky cannot write there. Open it from the page, and write in ${orchestratorNames[orchestrator]}.`,
      };
    }
    const [bot, ...more] = leads;
    if (!bot) throw wrong("This project has no Chief of Staff.");
    if (more.length)
      throw wrong(
        "This project has several bots that can lead its work. Start the conversation with one of them on the page.",
      );
    const made = await startWith(place, bot, question, id("message"));
    return madeDraft(path, {
      ...made,
      lines: [
        ...made.lines!,
        "It reads the state of the project and proposes a plan. Nothing of it starts before you approve it.",
      ],
    });
  },
  happened: async ({ projects }, { ids }) =>
    launchEnd(projects.assignment(ids.message)),
});

const talkers = ({ overview, project }: Omit<Place, "ducky">, job?: string) =>
  botsOf(overview.bots, project.sourceId).filter((b) =>
    job ? talkOf(b) === job : !!talkOf(b),
  );

const bot = text.min(1).max(200);

export const chatActions = [
  ofChats({
    name: "chat-ask",
    about:
      "Writes to an Assistant of the project, in its open conversation or a new one.",
    input: { bot, text: words },
    async make({ id, input, ...place }) {
      const { overview, project } = place;
      const off = projectProblem(project, overview);
      if (off) throw wrong(off);
      const who = named(talkers(place, chatJob), input.bot, "Assistant");
      const chat = openOne(place, who);
      if (!chat) return startWith(place, who, input.text, id("message"));
      const agent = overview.agents.find((a) => a.id === chat.agentId);
      const problem = lostOf(chat, agent) ?? (agent && notNow(agent));
      if (problem) throw wrong(problem);
      const sent = { bot: who, instructions: input.text };
      const prompt = chatMessage(project, sent, canCreateIssues(project, who));
      return {
        request: {
          ...{ type: "ask", id: id("message"), projectId: project.id },
          ...{ chat: chat.id, instructions: input.text, prompt },
        },
        title: `Writes to ${who.name}.`,
        lines: [
          `Project: ${project.name}`,
          "Your text: " + input.text,
          `It goes to the open conversation in ${orchestratorNames[chat.orchestrator]}. You answer the questions there.`,
        ],
        prompts: [{ name: "Message", text: prompt }],
        target: `chat ${project.id} ${who.id}`,
        done: "Sent. Open the conversation to answer",
      };
    },
    happened: async ({ projects }, { ids }) =>
      launchEnd(projects.assignment(ids.message)),
  }),
  define<{ task: string }>({
    ...{ name: "talk", command: "do", values: ["task"], needsCode: true },
    ...{ path: "/api/talks", input: z.strictObject({ task: taskRef }) },
    about: "Starts the conversation of a task with the Chief of Staff.",
    async draft(ducky, project, { task }, id) {
      const draft = talking(await workOf(ducky, project, task), id("message"));
      if (!draft)
        throw wrong("The page offers no conversation about this task now.");
      return draft;
    },
    happened: async ({ projects }, { ids }) =>
      launchEnd(projects.assignment(ids.message)),
    result: ofWork,
  }),
  ofChats({
    name: "chat-link",
    about:
      "Makes an agent in the main folder the conversation of the project, or of one Assistant.",
    needsCode: false,
    input: { agent: resourceId, bot: bot.optional() },
    make({ id, input, ...place }) {
      const who = input.bot
        ? named(talkers(place), input.bot, "teammate")
        : undefined;
      const earlier = chatsOf(place).find((c) => c.botId === who?.id);
      if (earlier && !["gone", "unconfirmed"].includes(earlier.state.kind))
        throw wrong("It has a conversation already. Unlink that one first.");
      return {
        request: {
          ...{ type: "link", id: id("link"), projectId: place.project.id },
          ...{ agentId: input.agent, botId: who?.id, replaces: earlier?.id },
        },
        title: "Links this conversation.",
        ...{ target: "chat " + place.project.id, done: "Conversation linked" },
      };
    },
  }),
  ofChats({
    name: "chat-unlink",
    about:
      "Forgets the conversation of the project, or of one teammate. It stays in its tool.",
    needsCode: false,
    input: { bot: bot.optional() },
    make({ input, ...place }) {
      const chat = chatNamed(place, input.bot);
      return {
        request: { type: "unlink", id: chat.id, projectId: place.project.id },
        title: "Unlinks this conversation.",
        target: "chat " + place.project.id,
        done: `Conversation unlinked. It stays in ${orchestratorNames[chat.orchestrator]}.`,
      };
    },
  }),
  ofChats({
    name: "chat-name",
    about: "Gives a conversation the name of its teammate in its tool.",
    needsCode: false,
    input: { bot },
    make({ input, ...place }) {
      const chat = chatNamed(place, input.bot);
      return {
        request: { type: "name", id: chat.id, projectId: place.project.id },
        title: "Renames this conversation.",
        target: "chat " + place.project.id,
        done: "Conversation renamed in " + orchestratorNames[chat.orchestrator],
      };
    },
  }),
];

// The bot can be deleted since, so its ID counts without it.
function chatNamed(place: Omit<Place, "ducky">, wanted?: string) {
  const all = chatsOf(place).map((chat) => ({
    chat,
    id: chat.botId ?? "",
    name:
      place.overview.bots?.find((b) => b.id === chat.botId)?.name ??
      (chat.botId ? "A deleted teammate" : "Project chat"),
  }));
  const found = wanted
    ? named(all, wanted, "conversation").chat
    : all.find((c) => !c.chat.botId)?.chat;
  if (found) return found;
  throw wrong(
    `The project has no conversation without a teammate. Give one of these: ${all.map((c) => c.name).join(", ")}.`,
  );
}
