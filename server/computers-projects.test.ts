import { type Snapshot } from "../shared/schema/snapshot.ts";
import { wholePage } from "./whole-page.fixture.ts";
import "../testing/setup.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { type FolderCheck, type FolderList } from "../shared/schema/folders.ts";
import { type ComputerList } from "../shared/schema/computers.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { withoutList } from "../shared/tasks.ts";
import { orcaElsewhere } from "../services/orca/server.ts";
import { createChecks } from "./computers/check.ts";
import { type Context } from "./context.ts";
import { type Answer, type Call } from "./route.ts";
import { computers as routes } from "./routes/computers.ts";
import { farWorld } from "./computers/world.fixture.ts";

// Projects that are on several computers, and the choice where each one runs.

type Far = Awaited<ReturnType<typeof farWorld>>;

const change = (f: Far, more: object) =>
  f.w.post("computers", {
    ...{ id: f.computer, name: "The Linux computer", ssh: "linux" },
    ...{ on: true, orca: "pairing", paseo: true },
    ...more,
  });

const runsOn = (f: Far, computer?: string) =>
  f.w.post("computers/runs-on", { sourceId: f.w.project.sourceId, computer });

test("work stays on its computer when the project moves, and the next work goes to the new one", async (t) => {
  const f = await farWorld(t);
  const request = await f.start(f.onIt());
  assert.equal((await runsOn(f)).status, 200);
  await f.w.observe();
  f.write(request);
  await f.w.observe();
  // What follows the first work is not on this Mac.
  const here = () => f.w.state.started.map((s) => s.requestId);
  assert.deepEqual(here(), []);
  const next = f.w.approved({ requestId: crypto.randomUUID() });
  const { status, body } = await f.w.post("launch", next);
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(here(), [next.requestId]);
});

test("a project without its folder on this Mac keeps its work, bots and settings elsewhere", async (t) => {
  const f = await farWorld(t);
  const before = await f.w.read();
  rmSync(f.w.root, { recursive: true });
  f.w.state.workspaces = [];
  await f.w.observe();
  const after = await f.w.read();
  assert.deepEqual(after.projects, before.projects);
  assert.deepEqual(after.bots, before.bots);
  assert.deepEqual(after.workflows, before.workflows);
  assert.deepEqual(
    after.tasks.map((task) => task.id),
    before.tasks.map((task) => task.id),
  );
  const request = await f.start(f.onIt());
  assert.deepEqual(
    f.state.started.map((s) => s.requestId),
    [request.requestId],
  );
  // On this Mac, nothing can start any more.
  assert.equal((await runsOn(f)).status, 200);
  const { status } = await f.w.post("launch", f.w.approved());
  assert.notEqual(status, 200);
  assert.deepEqual(f.w.state.started, []);
});

test("the same path is another project on another computer", async (t) => {
  const f = await farWorld(t, {}, "paseo", { bare: true });
  const { computer, there, w } = f;
  const { repositories } = there;
  const at = there.path(there.folder(w.root));
  repositories.init(at, "git@github.com:example/other.git");
  repositories.connect(at, there.path("/srv/github"));
  repositories.fetch(at);
  repositories.setDefault(at, "main");
  const place = `${computer}:${w.root}`;
  const found = await w.get(
    `folder?${new URLSearchParams({ path: w.root, computer })}`,
  );
  const check = found.body as FolderCheck;
  assert.equal(found.status, 200, JSON.stringify(found.body));
  assert.deepEqual(
    [check.id, check.repository, check.added],
    [place, "example/other", false],
  );
  const add = {
    ...{ sourceId: place, workspaceId: place, orchestrators: ["paseo"] },
    tasks: withoutList(place),
  };
  const answer = await w.post("projects", add);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const { project } = answer.body;
  assert.equal(project.sourceId, place);
  assert.deepEqual(f.state.projects.paseo, [w.root]);
  // One with nothing at work is only in what Ducky knows of the projects.
  const data = await wholePage(
    async (route) => (await w.get(route)).body as Snapshot,
    w.dbPath,
  );
  assert.deepEqual(
    data.projects!.map((p) => p.sourceId).sort(),
    [w.root, place].sort(),
  );
  // It has no folder on this Mac.
  const moved = await w.post("computers/runs-on", { sourceId: place });
  assert.match(moved.body.error, /no folder on this Mac/);
});

test("a folder there is not added twice", async (t) => {
  const f = await farWorld(t);
  const place = `${f.computer}:${f.root}`;
  const answer = await f.w.post("projects", {
    ...{ sourceId: place, workspaceId: place, orchestrators: [] },
    tasks: withoutList(place),
  });
  assert.equal(answer.status, 409);
  assert.match(answer.body.error, /already the one of a project/);
});

test("the folders of another computer are listed there, without the hidden ones", async (t) => {
  const f = await farWorld(t);
  for (const name of ["code/one/.git", ".secret"])
    f.there.folder("/account/" + name);
  const list = async (more: object) =>
    await f.w.get(
      "folders?" + new URLSearchParams({ computer: f.computer, ...more }),
    );
  const first = (await list({ path: `${f.computer}:/account` }))
    .body as FolderList;
  assert.deepEqual(
    [first.name, first.parent, first.folders.map((one) => one.name)],
    ["~", undefined, ["code"]],
  );
  const [code] = first.folders;
  const inside = (await list({ path: code.id })).body as FolderList;
  assert.deepEqual(inside.folders, [
    { ...{ id: code.id + "/one", name: "one" }, git: true, added: false },
  ]);
  const hidden = await list({ path: `${f.computer}:/account/.secret` });
  assert.equal(hidden.status, 403);
  f.there.become("away");
  const away = await list({});
  assert.deepEqual(
    [away.status, away.body.error],
    [502, "The Linux computer does not answer. Try again."],
  );
});

for (const [what, more] of [
  ["the computer", { on: false }],
  ["its tool", { paseo: undefined }],
  ["its address", { ssh: "other" }],
] as const)
  test(`${what} stays while a task works there`, async (t) => {
    const f = await farWorld(t);
    await f.start(f.onIt());
    await f.w.observe();
    const refused = await change(f, more);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /still has work of Ducky: the workflow/);
    assert.deepEqual(f.computers.saved()[0].paseo, true);
    // The other tool has no work there.
    assert.equal((await change(f, { orca: undefined })).status, 200);
  });

test("a computer without work can be turned off, and nothing asks it then", async (t) => {
  const f = await farWorld(t);
  assert.equal((await change(f, { on: false })).status, 200);
  f.there.state.asked.length = 0;
  await f.w.observe();
  await f.w.read();
  assert.deepEqual(f.there.state.asked, []);
  const { body } = await f.w.post("launch", f.onIt());
  assert.match(body.error, /The Linux computer is turned off in Settings/);
});

test("a computer whose check failed is not ready", async (t) => {
  const f = await farWorld(t);
  const state = async () =>
    ((await f.w.get("computers")).body as ComputerList).computers[0].state;
  const check = () => f.w.post("computers/check", { id: f.computer });
  await check();
  assert.equal(await state(), "ready");
  const { claude } = f.there.programs;
  delete f.there.programs.claude;
  await check();
  assert.equal(await state(), "missing");
  f.there.programs.claude = claude;
  await check();
  assert.equal(await state(), "ready");
});

test("a new computer is off, has its own name, and is there once", async (t) => {
  const f = await farWorld(t);
  const add = (more: object) =>
    f.w.post("computers", {
      ...{ name: "Another", ssh: "another", on: true, paseo: true },
      ...more,
    });
  for (const wrong of [
    ...[{ ssh: "-oProxyCommand=x" }, { ssh: "a b" }, { name: " " }],
    { paseo: undefined },
  ])
    assert.equal((await add(wrong)).status, 400, JSON.stringify(wrong));
  for (const taken of [
    ...[{ ssh: "linux" }, { name: "the linux COMPUTER" }],
    { orca: "pairing" },
  ])
    assert.equal((await add(taken)).status, 409, JSON.stringify(taken));
  const { body, status } = await add({});
  assert.equal(status, 200);
  assert.match(body.id, /^computer-[0-9a-f]{8}$/);
  const list = (await f.w.get("computers")).body as ComputerList;
  assert.deepEqual(
    list.computers.map(({ name, ssh, state }) => [name, ssh, state]),
    [
      ["The Linux computer", "linux", "ready"],
      ["Another", "another", "off"],
    ],
  );
});

test("a tool that is turned on later learns the projects there at the next check", async (t) => {
  const f = await farWorld(t);
  f.state.projects.orca = [];
  const { body } = await f.w.post("computers/check", { id: f.computer });
  assert.deepEqual(
    (body as { items: { ok: boolean }[] }).items.filter((i) => !i.ok),
    [],
  );
  const known = (id: OrchestratorId) => f.state.projects[id];
  assert.deepEqual([known("orca"), known("paseo")], [[f.root], [f.root]]);
  f.state.projects.orca = [];
  f.state.adds = false;
  const again = await f.w.post("computers/check", { id: f.computer });
  const { items } = again.body as { items: { what: string; help?: string }[] };
  assert.match(
    items.at(-1)!.what + items.at(-1)!.help,
    /Projects.*Orca did not/,
  );
});

test("the choices of a form come from the computer that it names", async (t) => {
  const f = await farWorld(t);
  f.state.accounts = ["far"];
  const ask = (path: string, more: object = {}) =>
    f.w.get(
      `${path}?${new URLSearchParams({ orchestrator: "paseo", provider: "codex", ...more })}`,
    );
  const { computer } = f;
  const ids = ({ body }: { body: { accounts: { id: string }[] } }) =>
    body.accounts.map((account) => account.id);
  assert.deepEqual(ids(await ask("accounts", { computer })), ["far"]);
  assert.ok(!ids(await ask("accounts")).includes("far"));
  assert.equal((await ask("tools", { computer })).status, 200);
  assert.deepEqual((await ask("models", { computer })).body, []);
  f.computers.change((all) => all.map((c) => ({ ...c, on: false })));
  const { body, status } = await ask("accounts", { computer });
  assert.equal(status, 502);
  assert.match(body.error, /could not read the Codex accounts/);
});

test("a paired device learns no SSH name, and gets no pairing", async (t) => {
  const f = await farWorld(t);
  const checks = createChecks(
    f.computers,
    new Map([["orca", { elsewhere: orcaElsewhere(async () => pairings) }]]),
  );
  const pairings = { environments: [{ id: "other", name: "Another" }] };
  const [list] = routes({
    services: { checks, computers: f.computers },
  } as unknown as Context);
  const ask = async (device?: Call["device"]) => {
    const answer = await list.answer({ device } as Call);
    return (answer as Answer).body as ComputerList;
  };
  const mac = await ask();
  assert.deepEqual([mac.computers[0].ssh, mac.pairings.length], ["linux", 1]);
  const phone = await ask({ id: "one", token: "two" });
  assert.deepEqual(phone.pairings, []);
  assert.ok(!JSON.stringify(phone).includes('"ssh"'));
});
