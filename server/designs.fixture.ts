import { ask, keyOf } from "./final.fixture.ts";
import { lead, onGitHub, uuid, world, type Home } from "./workflows.fixture.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { approvePath } from "../shared/approval.ts";
import { defaultFormat } from "../shared/designs.ts";
import { type DesignDetail } from "../shared/schema/designs.ts";
import { type Bot } from "../shared/schema/bots.ts";
import {
  type ApprovedLaunch,
  type LaunchRequest,
} from "../shared/schema/launch.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { type LaunchInput } from "./orchestrators/index.ts";
import { memory } from "./repositories.fixture.ts";

export const file = "specs/issue-1.md";

export type Form = {
  type: "start";
  request: ApprovedLaunch;
  build: ApprovedLaunch;
};

// A project with a designer. `tree` is the worktree of the design once it started.
export async function studio(
  t: TestContext,
  {
    tool = "paseo",
    settings,
    prepare,
    home = onGitHub,
  }: {
    home?: Home;
    tool?: OrchestratorId;
    settings?: Partial<Workflow>;
    // Changes the repository on GitHub, before anything starts.
    prepare?: (github: string) => void;
  } = {},
) {
  const w = await world(t, settings, tool, home);
  if (prepare) {
    prepare(w.github);
    memory.add(w.github);
    memory.commit(w.github, "prepared");
    memory.fetch(w.root);
  }
  const designer: Bot = {
    ...w.bots[0],
    ...{ id: uuid(7), name: "Bot 7", kind: "architect", instructions: "Draw." },
  };
  const save = (...bots: Bot[]) => w.post("bots", { type: "save", bots });
  const saved = await save(designer);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const s = {
    ...w,
    designer,
    save,
    tree: "",
    ids: { design: "", build: "" },
    // What the form sends.
    form(
      write: Partial<LaunchRequest> = {},
      build: Partial<LaunchRequest> = {},
    ): Form {
      const { workflow: _, ...request } = w.approved({
        profile: "architect",
        design: { kind: "write", format: defaultFormat },
        bot: { id: designer.id, instructions: designer.instructions },
        ...write,
      });
      const built = w.approved({ design: { kind: "follow" }, ...build });
      if (!w.workflow.on) delete built.workflow;
      return { type: "start", request, build: built };
    },
    send: (body: object) => w.post("designs", body),
    async start(form: Form = s.form()): Promise<Form> {
      const answer = await s.send(form);
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      s.ids = { design: form.request.requestId, build: form.build.requestId };
      s.tree = answer.body.assignment.workspaceId;
      // Its builder will have nothing against the design.
      w.state.answers[w.agent(s.ids.build)] = "The work is done.";
      return form;
    },
    write(text: string, path = file) {
      mkdirSync(join(s.tree, "specs"), { recursive: true });
      writeFileSync(join(s.tree, path), text);
    },
    // The designer ends, a minute after its last work.
    rest: (): void => w.end(w.agent(s.ids.design)),
    // Until the design waits for the owner.
    async designed(form?: Form): Promise<Form> {
      const sent = await s.start(form);
      s.write("# Plan\n\nKeep it small.\n");
      s.rest();
      return sent;
    },
    async detail(): Promise<DesignDetail> {
      const { status, body } = await w.get("designs/" + s.ids.design);
      assert.equal(status, 200, JSON.stringify(body));
      return body;
    },
    state: w.state,
    shown: async () => (await w.read()).designs!,
    async approve(version?: string): ReturnType<typeof w.post> {
      version ??= (await s.detail()).now!.version;
      return s.send({ type: "approve", id: s.ids.design, version });
    },
    // Which releases can read the database.
    version() {
      const db = new DatabaseSync(w.dbPath, { readOnly: true });
      const { user_version } = db.prepare("PRAGMA user_version").get()!;
      db.close();
      return user_version;
    },
    skip: (): ReturnType<typeof w.post> =>
      s.send({ type: "skip", id: s.ids.design }),
    // Its worktree, as the page Worktrees shows it.
    row: async () =>
      (await w.get("worktrees")).body.worktrees.find(
        (tree: { id: string }) => tree.id === s.tree,
      ),
    status: () => memory.git.uncommittedFiles(s.tree),
    rules: () =>
      readFileSync(join(w.root, ".git/info/exclude"), "utf8")
        .split("\n")
        .filter((line) => line && !line.startsWith("#")),
    // What the builders were asked, without the designers.
    builds: (): LaunchInput[] =>
      w.state.started.filter((asked) => asked.requestId === s.ids.build),
  };
  return s;
}

export type Studio = Awaited<ReturnType<typeof studio>>;

export const refused = (
  { status, body }: { status: number; body: { error?: string } },
  wanted: number,
  reason: RegExp,
) => {
  assert.equal(status, wanted, JSON.stringify(body));
  assert.match(body.error!, reason);
};

export const kindOf = async (s: Studio) => (await s.detail()).design.state.kind;

// A design with the two parts that the format asks for.
export const plan = (text = "Keep it small.") =>
  `# Plan\n\n${text}\n\n# Steps for the builder\n\n1. Change one file.\n`;

// The messages of the Chief of Staff about designs, in their order.
export const readers = (s: Studio) =>
  s.state.asked.filter((a) => a.prompt.includes(approvePath));

const short = { reason: "Read all of it.", decisions: [] };

export const approval = { answer: "approve", ...short };
export const change = { answer: "change", message: "Name the file.", ...short };
export const question = {
  ...{ answer: "ask", question: "Keep the old rows?", because: "loss" },
  recommend: { do: "approve" },
  ...short,
};

// A project whose Chief of Staff approves the designs.
export async function approving(
  t: TestContext,
  { settings, ...more }: Parameters<typeof studio>[1] = {},
) {
  const s = await studio(t, {
    ...more,
    settings: { openPR: true, final: lead, ...settings },
  });
  const c = Object.assign(s, {
    // What the Chief of Staff asks or answers with its key.
    ask: (body?: object, key = keyOf(readers(s).at(-1)!.prompt)) =>
      ask(s, body, key, approvePath),
    // Its conversation starts at one look, and gets the design at the next one.
    async look() {
      await s.observe();
      await s.observe();
    },
    async reading(text = plan()) {
      await s.start();
      s.write(text);
      s.rest();
      await c.look();
      assert.equal(readers(s).length, 1, JSON.stringify(await s.shown()));
    },
    // It reads the design, gives this answer and ends its turn.
    async answer(verdict: object) {
      const { status, body } = await c.ask();
      assert.equal(status, 200, JSON.stringify(body));
      const answer = await c.ask({ version: body.design.version, ...verdict });
      assert.equal(answer.status, 200, JSON.stringify(answer.body));
      s.end(s.agent(readers(s).at(-1)!.requestId));
      return body;
    },
    // The designer changes the file, and ends.
    async redraw(text: string) {
      s.write(text);
      s.rest();
      await c.look();
    },
    said: (n: number, id = s.agent(s.ids.design)) =>
      s.state.sent.filter((m) => m.id === id).at(n)?.prompt,
    // The builder ends with these words.
    stops(words: string) {
      const id = s.agent(s.ids.build);
      s.state.answers[id] = words;
      s.end(id);
    },
    one: async () => (await s.shown())[0],
  });
  return c;
}

export type Approving = Awaited<ReturnType<typeof approving>>;
