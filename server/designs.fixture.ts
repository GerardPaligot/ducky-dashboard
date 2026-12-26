import { git, uuid, world } from "./workflows.fixture.ts";
import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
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
  }: {
    tool?: OrchestratorId;
    settings?: Partial<Workflow>;
    // Changes the repository on GitHub, before anything starts.
    prepare?: (github: string) => void;
  } = {},
) {
  const w = await world(t, settings, tool);
  if (prepare) {
    prepare(w.github);
    git(w.github, "add", "-f", ".");
    git(w.github, "commit", "-q", "-m", "prepared");
    git(w.root, "fetch", "-q", "origin");
  }
  const designer: Bot = {
    ...w.bots[0],
    ...{ id: uuid(7), name: "Bot 7", job: "architect", instructions: "Draw." },
  };
  const save = (...bots: Bot[]) => w.post("bots", { type: "save", bots });
  assert.equal((await save(designer)).status, 200);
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
    status: (): string =>
      git(s.tree, "status", "--porcelain", "--untracked-files=all"),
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
