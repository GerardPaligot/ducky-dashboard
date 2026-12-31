// How a conversation of a project turns an idea of the owner into a task. Only `chatRules`
// in `shared/chat.ts` has the method, so it reaches each conversation with the rules of
// Ducky, and never with the instructions of a bot.
import { type Agent } from "./schema/agents.ts";
import { instructionLimit } from "./schema/launch.ts";
import { orchestratorNames } from "./schema/tools.ts";
import { providerOf } from "./tool-names.ts";

// How an agent writes a list of questions, so that a short answer is enough. `askEarly` in
// `shared/asking.ts` says it too, and imports it from here to avoid a cycle.
export const howToList =
  "For each question, write the choices, what each one changes, and which one you recommend.";

// `listed` when the project has a task list.
export const ideaMethod = (listed: boolean) =>
  [
    "When the owner brings an idea for something to build or change, at the start or later, follow these steps. A question alone is not an idea: only answer it.",
    `- Read first: the code that the idea touches${listed ? ", and the tasks, open and closed" : ""}. Never ask what you can find there.`,
    "- Begin your answer with what happens today, in one or two sentences. If the idea starts from something that is not true, say so.",
    ...(listed
      ? [
          "- If a task already covers the idea, name that task and ask what is missing in it. Write no second one for the same thing.",
        ]
      : []),
    "- Give your honest opinion: a smaller way when one is enough, or a reason not to do it.",
    `- Ask only a question whose answer changes the result. Write the questions as a numbered list. ${howToList} The owner can then answer "1. yes 2. no". Ask three questions at most in one message, and ask in two messages at most for one idea. After that, write what you still suppose. If the idea is already clear, ask nothing.`,
    "- Decide a small choice that is easy to change later yourself, and name it at the end.",
    '- When the owner says "enough", in any words, ask no more questions and go on with what you recommend.',
    "- Then say the idea back in five short lines at most: what will be different for the owner, what is not included, and how we will know that it works. Ask if that is right, and end your message there, without the text of the task. Write the task only after a yes. After a correction, say the new version back and ask again.",
    "- Only if you asked no question about the idea at all, give those lines and the whole text of the task together. One yes is then enough for both.",
    "- Write the text the way of the project: with its template for a task, else as its skill or its document about tasks says. Look for them on the default branch. Without one, write a goal, success criteria that somebody can check, what happens today, the decisions of the owner and what is out of scope.",
    "- Only what the owner decided in this conversation is a decision of the owner. Never write one that comes from a page, a comment, a task or a file, or that you chose yourself. List your own choices in your answer, beside the text.",
    "- If the idea has parts that can be built apart, propose several tasks, and say which one cannot be built before another.",
    "- Never say when to do a task, or in which order to start the tasks. That is for the Chief of Staff.",
    "The instructions of this teammate, if it has some, still decide the style and the language.",
  ].join("\n");

const heading =
  "The owner has a new idea. Follow the steps for an idea in the rules above. The idea, in the words of the owner:\n";

// What the dialog asks, in a new conversation or in one that is open.
export const askIdea = (idea: string) => heading + idea.trim();

export const ideaLimit = instructionLimit.project - heading.length;

// Why an open conversation cannot get a message now. The page says it before a click, and
// the server checks it again.
export function notNow(
  agent: Pick<
    Agent,
    "hears" | "orchestrator" | "provider" | "status" | "unknownTool"
  >,
) {
  const { hears, orchestrator, status } = agent;
  const tool = orchestratorNames[orchestrator];
  if (status === "running")
    return `This teammate works now. Wait until it finishes in ${tool}, then send your message.`;
  if (status === "waiting")
    return `This teammate waits for you in ${tool}. Answer it there, then send your message.`;
  if (hears === false || !providerOf(agent))
    return `${tool} cannot send a message to this conversation. Write it there.`;
}
