// The command of the owner against a whole Ducky, in one process.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { type World } from "../server/workflows.fixture.ts";
import { withPaths } from "../shared/history.ts";
import { known } from "../shared/schema/known.ts";
import { snapshot } from "../shared/schema/snapshot.ts";
import { withKnown } from "../shared/state/known.ts";
import { pageOf, pullsIn } from "../shared/state/page.ts";
import { subjectOf } from "../shared/state/stage-subject.ts";
import { stageOf } from "../shared/state/stage.ts";
import { busyTasks } from "../shared/state/work.ts";
import { run, type Tools } from "./commands.ts";
import { openService } from "./service.ts";

type Ids = Record<string, string>;

// What a world needs for the commands.
type Around = Pick<
  World,
  "get" | "page" | "project" | "restart" | "root" | "services"
>;

// The variables of a command that asks this Ducky.
export const asksPage = ({ origin, socket }: ReturnType<World["page"]>) => ({
  ...{ DUCKY_ADDRESS: origin, DUCKY_SOCKET: socket },
});

export function terminal(
  w: Pick<Around, "page" | "root" | "services">,
  more: Partial<Tools> = {},
) {
  const opened: string[] = [];
  const said: string[] = [];
  const tools: Tools = {
    service: (asking) => openService(asksPage(w.page()), asking),
    signs: async () => ({ agents: [], unclear: false }),
    ...{ folder: w.root, git: async () => undefined },
    openLink: (url) => opened.push(url),
    input: async () => Buffer.from(""),
    // No real time passes in a test.
    ...{ terminal: false, pause: async () => {} },
    say: (text) => void said.push(text),
    ask: async () => undefined,
    ...more,
  };
  const ducky = async (...args: string[]) => {
    const answer = await run(args, tools);
    assert.equal(typeof answer, "string");
    return answer as string;
  };
  // What a command that changes something prints, and its exit code.
  const does = async (...args: string[]) => {
    const answer = await run(args, tools);
    assert.ok(typeof answer === "object");
    return { code: answer.code, text: String(answer.body) };
  };
  const act = Object.assign(does, {
    // Ducky does not know any more how the action of this code ended.
    lose(code: string) {
      const db = new DatabaseSync(w.services.dbPath!);
      db.prepare(
        "UPDATE confirmations SET state='unknown', record=json_remove(record,'$.outcome') WHERE code=?",
      ).run(code);
      db.close();
    },
  });
  return { act, ducky, opened, said };
}

type Act = ReturnType<typeof terminal>["act"];

// Reads the code from the JSON, as a script does, and confirms with it.
export async function confirms(act: Act, ...args: string[]) {
  const asked = await act(...args, "--json");
  assert.equal(asked.code, 0, asked.text);
  const { code, shown } = JSON.parse(asked.text);
  const confirm = () => act(...args, "--json", "--confirm", code);
  const { code: exit, text } = await confirm();
  assert.equal(exit, 0, text);
  // The same code only says again what it did.
  assert.deepEqual(await confirm(), { code: 0, text });
  return { confirm, code, shown, result: JSON.parse(text) };
}

// The same, and after a lost answer, Ducky finds in its records that the action happened.
export async function twice(act: Act, ...args: string[]) {
  const { code, confirm, result, shown } = await confirms(act, ...args);
  act.lose(code);
  const found = JSON.parse((await confirm()).text);
  assert.deepEqual([found.state, found.says], ["done", result.says]);
  return { shown, result };
}

export const refuses = async (act: Act, args: string[], reason: RegExp) => {
  const { code, text } = await act(...args);
  assert.equal(code, 1, text);
  assert.match(text, reason);
};

// The commands show what the page read before.
export async function shown(w: Around) {
  // As the installed version keeps it.
  w.services.shared = true;
  await w.restart();
  assert.equal((await w.get("snapshot")).status, 200);
  assert.equal((await w.get(`projects/${w.project.id}`)).status, 200);
}

// A task of a Ducky, from the command alone. After each step, the command says what the page
// shows, whatever both of them read.
export async function flow(w: Around & Pick<World, "observe">, taskId: string) {
  await shown(w);
  const owner = terminal(w);
  const get = async (path: string) => {
    const { body, status } = await w.get(path);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };

  // What the rules of the page make of its own answers.
  async function onPage() {
    const overview = withKnown(
      withPaths(snapshot.parse(await get("snapshot"))),
      known.parse(await get("known")),
    );
    const page = withPaths(
      snapshot.parse(await get("projects/" + w.project.id)),
    );
    const project = overview.projects?.find((p) => p.id === w.project.id);
    const view = pageOf(overview, page, w.project.id);
    const task = view.tasks.find((t) => t.id === taskId);
    assert.ok(task, "The page does not show the task");
    const pulls = pullsIn(view, overview);
    const busy = busyTasks(overview, view);
    const subject = subjectOf(
      { task },
      { view, overview, project, busy, pulls },
    );
    const { needed, now, words } = stageOf(subject, { short: true });
    return {
      ...{ kind: now.kind, label: words.label, tone: words.tone },
      ...{ needsYou: needed, pulls: subject.prs.map((p) => p.number) },
    };
  }

  // Both say the same, and this is what they say.
  async function state() {
    const page = await onPage();
    const { needsYou, pulls, state } = JSON.parse(
      await owner.ducky("task", taskId, "--json"),
    );
    assert.deepEqual(
      {
        ...{ kind: state.kind, label: state.label, tone: state.tone, needsYou },
        pulls: pulls.map((p: { number: number }) => p.number),
      },
      page,
    );
    return page;
  }

  return {
    ...owner,
    state,
    // Shows the action, does it with its code, and compares. Gives the result with its IDs.
    async step(...args: string[]) {
      const asked = await owner.act(...args, "--json");
      assert.equal(asked.code, 0, asked.text);
      const { code } = JSON.parse(asked.text);
      const done = await owner.act(...args, "--json", "--confirm", code);
      assert.equal(done.code, 0, done.text);
      await state();
      return JSON.parse(done.text) as { says: string; ids: Ids };
    },
    // Somebody else did something, and Ducky looked.
    async after(happens: () => unknown) {
      await happens();
      await w.observe();
      return state();
    },
  };
}
