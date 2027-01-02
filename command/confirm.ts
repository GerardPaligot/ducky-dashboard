// The one way for a command to change something that matters. The service says what will
// happen and gives a code. Nothing happens before this code, or a yes in a terminal.
//
// To add such a command, write its action in `server/actions/`, then a line in
// `command/work.ts` that gives its name and its input to `confirmed`. See
// `.agents/docs/flows/confirmations.md`.
import { agentAnswer } from "../shared/schema/answers.ts";
import { outcome, type Outcome } from "../shared/schema/confirmations.ts";
import { taskAnswer, type TaskAnswer } from "./answers.ts";
import { type Given } from "./arguments.ts";
import { type Output, type Own } from "./commands.ts";
import { findProject } from "./project.ts";
import { Failed, Lost, Refused } from "./service.ts";
import { clean } from "./clean.ts";
import { isPlanned, isWorking } from "./text.ts";

type Asked = {
  action: string;
  input: Record<string, unknown>;
  // In place of the project of this folder, for what every project shares. Null for what has
  // no project.
  projectId?: string | null;
  // False for what loses nothing. It then happens at once, unless Ducky asks for a code all
  // the same.
  needsCode?: boolean;
  // What `--wait` looks at. A task, unless it has none.
  follows?: "agent";
};

const again = "Run the same command again to look.";

// A start can wait for its agent.
const limit = 300_000;

// One word for a shell. Most need no quotes.
const quoted = (word: string) =>
  /^[\w@%+=:,./#-]+$/.test(word) && !word.startsWith("#")
    ? word
    : `'${word.replaceAll("'", `'\\''`)}'`;

// The same command with this code, in place of an older one.
export function withCode(words: string[], code: string) {
  const end = words.indexOf("--");
  const options = end < 0 ? words : words.slice(0, end);
  const texts = end < 0 ? [] : words.slice(end);
  const kept = options.filter(
    (word, i) =>
      !/^--confirm(=|$)/.test(word) && options[i - 1] !== "--confirm",
  );
  return ["ducky", ...kept, "--confirm", code, ...texts].map(quoted).join(" ");
}

// A prompt keeps its lines.
const lines = (text: string) => text.split(/\r?\n/).map(clean).join("\n");

type Shown = Extract<Outcome, { state: "shown" | "changed" }>;

function shownText({ before, shown, state }: Shown, prompts?: true) {
  const { title, warnings } = shown;
  return [
    ...(state === "changed"
      ? ["Something changed since this code, so nothing was done. Now:"]
      : []),
    ...[title, ...shown.lines].map(clean),
    ...warnings.map((warning) => "Warning: " + clean(warning)),
    ...(before ? ["The same command ran before: " + clean(before)] : []),
    ...(prompts
      ? (shown.prompts ?? []).map(
          ({ name, text }) => `\nPrompt: ${clean(name)}\n${lines(text)}\n`,
        )
      : []),
  ].join("\n");
}

const codes: Record<Outcome["state"], Output["code"]> = {
  ...{ shown: 0, done: 0, changed: 1, refused: 1, page: 1, unknown: 3 },
};

// How many looks say the same before an answer that is behind counts. Ducky reads everything
// again each minute, also without a page.
const looks = 8;
const between = 15_000;

// Why the wait for this work ends, as long as the answer is not from before its last change.
export function endOf(task: TaskAnswer): string | undefined {
  const [need] = task.needs;
  if (task.needsYou || need)
    return `Needs you: ${need?.reason ?? task.state.label}`;
  return isWorking(task) || isPlanned(task)
    ? undefined
    : `The work ended: ${task.state.label}`;
}

const noTask = "--wait follows a task, and this work has none.";

// What `--wait` says in the end. It comes after the action, so no failure here hides its result.
type Ended = { says: string; code: Output["code"] };

async function waited(
  tools: Own,
  projectId: string,
  taskId: string | undefined,
): Promise<Ended> {
  if (!taskId) return { says: noTask, code: 0 };
  const path = `/api/work/${encodeURIComponent(taskId)}?project=${encodeURIComponent(projectId)}`;
  const service = tools.service();
  let last: string | undefined;
  let same = 0;
  let wasThere = false;
  let silent = 0;
  for (;;) {
    await tools.pause(between);
    let end: string | undefined;
    let behind = true;
    try {
      const { value } = await service.read(path, taskAnswer);
      wasThere = true;
      silent = 0;
      end = endOf(value);
      behind = !!value.behind;
    } catch (error) {
      if (!(error instanceof Failed)) throw error;
      // Ducky can restart, or not have read anything yet. That says nothing about the task.
      if (!(error instanceof Refused) || error.status !== 404) {
        if (++silent < looks) continue;
        return {
          says: `Nobody knows how the work ended. ${error.message}`,
          code: 3,
        };
      }
      // No list has it any more once it is over. It can also be too early to see it.
      silent = 0;
      behind = false;
      if (wasThere || same >= looks) end = "No list has this task any more.";
      else same++;
    }
    if (end && !behind) return { says: end, code: 0 };
    same = end && end === last ? same + 1 : end ? 1 : same;
    last = end;
    if (end && same >= looks) return { says: end, code: 0 };
  }
}

// The same for an agent without a task, until it does not work any more.
async function waitedAgent(tools: Own, id: string | undefined): Promise<Ended> {
  if (!id) return { says: "Ducky does not know which agent it is.", code: 3 };
  const service = tools.service();
  let missed = 0;
  for (;;) {
    await tools.pause(between);
    try {
      const { working } = await service.readOwn(
        "/api/answer?id=" + encodeURIComponent(id),
        agentAnswer,
      );
      missed = 0;
      if (!working)
        return {
          says: `The agent stopped. To read its answer: ducky show answer ${id}`,
          code: 0,
        };
    } catch (error) {
      if (!(error instanceof Failed)) throw error;
      // Its tool can need a moment to list it, and Ducky can restart.
      if (++missed >= looks)
        return {
          says: `Nobody knows how the work ended. ${error.message}`,
          code: 3,
        };
    }
  }
}

// Shows the action, or does it with a code or a yes. Gives what to print.
export async function confirmed(
  given: Given,
  tools: Own,
  { action, follows, input, needsCode = true, projectId: shared }: Asked,
): Promise<Output> {
  const service = tools.service();
  const projectId =
    shared === null
      ? ""
      : (shared ?? (await findProject(service, given, tools)).id);
  const ask = { action, ...(projectId && { projectId }), input };
  const print = (text: string, code: Output["code"]): Output => ({
    body: text + "\n",
    code,
  });

  // With the code of the owner, or for an action that needs none.
  async function act(code?: string): Promise<Outcome> {
    try {
      return await service.change(
        code ? "/api/confirmations/confirm" : "/api/actions",
        { ...ask, ...(code && { code }) },
        outcome,
        limit,
      );
    } catch (error) {
      if (!(error instanceof Lost)) throw error;
      const says = `Ducky did not answer, so nobody knows yet if it worked. ${again}`;
      return { state: "unknown", says, ids: {} };
    }
  }

  async function printed(result: Outcome, words: string[]): Promise<Output> {
    const code = codes[result.state];
    const { agent, task } = "ids" in result ? result.ids : {};
    const wait = () =>
      follows ? waitedAgent(tools, agent) : waited(tools, projectId, task);
    const waits = given.wait && result.state === "done";
    const link =
      result.state === "page" ? `${service.address}/${result.link}` : undefined;
    if (result.state === "shown" || result.state === "changed")
      checkWait(given, !!result.task || !!follows);
    if (given.json) {
      const ended = waits ? await wait() : undefined;
      return print(
        JSON.stringify({
          ...result,
          ...(link && { link }),
          ...(ended && { ended: clean(ended.says) }),
        }),
        ended?.code ?? code,
      );
    }
    if (result.state === "done" && result.once) {
      const { text, until } = result.once;
      return print(
        [
          ...[clean(result.says), lines(text)],
          ...(until ? ["It works until " + clean(until) + "."] : []),
        ].join("\n"),
        code,
      );
    }
    switch (result.state) {
      case "shown":
      case "changed":
        return print(
          `${shownText(result, given.prompts)}\nNothing was changed. To do it: ${withCode(words, result.code)}`,
          code,
        );
      case "page":
        tools.openLink(link!);
        return print(`${clean(result.says)}\n${link}`, code);
      case "done": {
        if (!waits) return print(clean(result.says), code);
        tools.say(clean(result.says));
        const ended = await wait();
        return print(clean(ended.says), ended.code);
      }
      default:
        return print(clean(result.says), code);
    }
  }

  if (given.confirm) {
    const result = await act(given.confirm);
    return printed(result, tools.words);
  }
  let result = needsCode
    ? await service.change("/api/confirmations/propose", ask, outcome, limit)
    : await act();
  if (!tools.terminal || given.json || given.stdin)
    return printed(result, tools.words);
  while (result.state === "shown" || result.state === "changed") {
    checkWait(given, !!result.task || !!follows);
    tools.say(shownText(result, given.prompts));
    const answer = (await tools.ask("Do it? (y/N) ")) ?? "";
    if (!/^(y|yes)$/i.test(answer.trim()))
      return print("Nothing was changed.", 0);
    const { code } = result;
    result = await act(code);
    // The same code says later what became of it.
    if (result.state === "unknown") {
      const { body } = await printed(result, tools.words);
      return print(`${String(body)}${withCode(tools.words, code)}`, 3);
    }
  }
  return printed(result, tools.words);
}

// A command that `--wait` cannot follow says it before anything happens.
export function checkWait({ wait }: Given, hasTask: boolean) {
  if (wait && !hasTask) throw new Failed(2, noTask);
}
