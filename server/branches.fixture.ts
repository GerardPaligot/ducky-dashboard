import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { type TestContext } from "node:test";
import { branchPath, nameBlanks } from "../shared/branches.ts";
import { type BranchName } from "../shared/schema/branches.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import { giveNameKey } from "./branches.ts";
import { memory } from "./repositories.fixture.ts";
import { openStores } from "./storage/index.ts";
import { automatic, world, type World } from "./workflows.fixture.ts";

// What a bot chooses in a project with a rule.
export const chosen = "fix/alex/round-total";

// The key that a prompt has to name the branch.
export const keyOf = (prompt: string) =>
  /ask \/api\/branch .*?Bearer ([\w-]{43})"/.exec(prompt)?.[1];

export async function sendName(
  { page }: Pick<World, "page">,
  key: string | undefined,
  body: unknown,
) {
  const answer = await fetch(page().origin + branchPath, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(key && { authorization: "Bearer " + key }),
    },
    body: JSON.stringify(body),
  });
  return { status: answer.status, body: await answer.json() };
}

// The key that Open PR gives now, also after the end of the work.
export function lateKey(t: TestContext, w: World, request: ApprovedLaunch) {
  const stores = openStores(w.dbPath);
  t.after(() => stores.close());
  return giveNameKey(stores, request.requestId, nameBlanks.key);
}

export function namesIn(dbPath: string): BranchName[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const rows = db.prepare("SELECT record FROM branchNames").all();
  db.close();
  return rows.map((row) => JSON.parse(String(row.record)));
}

// What `git push` to this branch does, from a branch of this Mac.
export function pushTo(
  { github, root }: Pick<World, "github" | "root">,
  local: string,
  name: string,
) {
  memory.setOrigin(github, "git@github.com:example/app.git");
  memory.connect(github, root);
  memory.fetch(github);
  memory.setRef(github, "refs/heads/" + name, "refs/remotes/origin/" + local);
}

export const branchesThere = async ({ root }: Pick<World, "root">) => [
  ...(await memory.git.remoteBranches(root)).keys(),
];

// A launch of this world, and what its bot can do about its branch.
export function naming(w: World, request: ApprovedLaunch, prompt: string) {
  const key = keyOf(prompt);
  const local = w.branchOf(request);
  return {
    ...{ key, local, prompt, request, w },
    ask: (name = chosen, more: object = {}) =>
      sendName(w, key, { name, ...more }),
    push: (name = chosen) => pushTo(w, local, name),
    open: (more: Partial<PR> = {}, name = chosen) =>
      w.openPull(request, { branch: name, ...more }),
    record: () => namesIn(w.dbPath).find((n) => n.launch === request.requestId),
    follows: async () => (await memory.git.upstreams(w.root)).get(local) ?? "",
  };
}

// The author wrote the code, and just got the message to open its pull request.
export async function opening(
  t: TestContext,
  settings: Partial<Workflow> = {},
  tool?: OrchestratorId,
  suffix = "",
) {
  const w = await world(t, { ...automatic, ...settings }, tool);
  w.state.suffix = suffix;
  const request = await w.launch();
  w.state.suffix = "";
  w.write(request);
  await w.observe();
  assert.equal(await w.at(), "waiting open");
  return naming(w, request, w.state.sent.at(-1)!.prompt);
}

export type Naming = Awaited<ReturnType<typeof opening>>;

// Its bot chose a name, pushed there and opened the pull request.
export async function named(
  t: TestContext,
  settings?: Partial<Workflow>,
  { pull, suffix, tool }: NamedAs = {},
) {
  const n = await opening(t, settings, tool, suffix);
  const { status } = await n.ask();
  assert.equal(status, 200);
  n.push();
  n.w.end(n.w.agent(n.request.requestId));
  n.open(pull);
  await n.w.observe();
  return n;
}

type NamedAs = {
  pull?: Partial<PR>;
  suffix?: string;
  tool?: OrchestratorId;
};
