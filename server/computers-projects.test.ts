import "../testing/setup.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { wholePage } from "./whole-page.fixture.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { z } from "zod";
import { computerId } from "../shared/places.ts";
import { type FolderCheck, type FolderList } from "../shared/schema/folders.ts";
import {
  computerName,
  noSsh,
  sshName,
  type ComputerList,
} from "../shared/schema/computers.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { withoutList } from "../shared/tasks.ts";
import { orcaElsewhere } from "../services/orca/server.ts";
import { createChecks } from "./computers/check.ts";
import { type Context } from "./context.ts";
import { type Answer, type Call } from "./route.ts";
import { computers as routes } from "./routes/computers.ts";
import { joinedLinux } from "./computers/pretend.fixture.ts";
import { farWorld } from "./computers/world.fixture.ts";

// Projects that are on several computers, and the choice where each one runs.

type Far = Awaited<ReturnType<typeof farWorld>>;

const change = (f: Far, more: object = {}) =>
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

// A computer that joined, and never had SSH. The page has no SSH name to send for it.
const joinedChange = (f: Far, more: object = {}) =>
  f.w.post("computers", {
    ...{ id: f.computer, name: joinedLinux.name, on: true, paseo: true },
    ...{ orca: joinedLinux.orca, pairing: joinedLinux.pairing },
    ...more,
  });

// With a task that works there.
async function working(t: TestContext, how: { isJoined?: boolean } = {}) {
  const f = await farWorld(t, {}, "paseo", how);
  const request = await f.start(f.onIt());
  await f.w.observe();
  const saved = () => f.computers.saved()[0];
  return {
    ...{ f, request, saved },
    async refuses(answer: ReturnType<typeof change>, says: RegExp) {
      const before = saved();
      const { body, status } = await answer;
      assert.equal(status, 409, JSON.stringify(body));
      assert.match(body.error, says);
      assert.deepEqual(saved(), before);
    },
    async accepts(answer: ReturnType<typeof change>) {
      const { body, status } = await answer;
      assert.equal(status, 200, JSON.stringify(body));
      assert.equal(saved().id, f.computer);
      const { assignments, checkouts } = await f.w.read();
      assert.deepEqual(
        checkouts!.map((c) => [c.computer, c.runs]),
        [[f.computer, true]],
      );
      assert.ok(assignments!.some((a) => a.requestId === request.requestId));
    },
  };
}

test("a joined computer can be turned off with work, and one with SSH cannot", async (t) => {
  const joined = await working(t, { isJoined: true });
  await joined.accepts(joinedChange(joined.f, { on: false }));
  assert.equal(joined.saved().on, false);
  // Its tool stays, also while it is off.
  const lacks = { on: false, paseo: undefined };
  await joined.refuses(
    joinedChange(joined.f, lacks),
    /still has work of Ducky/,
  );
  await joined.accepts(joinedChange(joined.f));
  // Off and without its tool, in one request.
  await joined.refuses(
    joinedChange(joined.f, lacks),
    /still has work of Ducky/,
  );
  assert.equal(joined.saved().on, true);
});

test("a joined computer without an SSH name gets another name, on and off", async (t) => {
  const { accepts, f, saved } = await working(t, { isJoined: true });
  const isSame = (name: string, on: boolean) =>
    assert.deepEqual(saved(), { ...joinedLinux, name, on });
  await accepts(joinedChange(f, { name: "First" }));
  isSame("First", true);
  await accepts(joinedChange(f, { name: "First", on: false }));
  await accepts(joinedChange(f, { name: "Second", on: false }));
  isSame("Second", false);
  const { computers } = (await f.w.get("computers")).body as ComputerList;
  assert.deepEqual(
    [computers[0].ssh, computers[0].pairing],
    [undefined, joinedLinux.pairing],
  );
});

test("a computer whose pairing was removed can be turned off, and not on", async (t) => {
  const { accepts, f, refuses } = await working(t, { isJoined: true });
  f.pairings.length = 0;
  await accepts(joinedChange(f, { name: "Another name" }));
  await accepts(joinedChange(f, { name: "Another name", on: false }));
  await refuses(joinedChange(f), /not paired any more\. Join it again/);
});

// Another pairing that the relay knows.
const other = "o".repeat(22);
const pairs = (f: Far, id: string, kind: "run" | "use" = "run") =>
  void f.pairings.push({
    ...{ id, name: "Studio", kind, isHere: true },
    pairedAt: new Date(0).toISOString(),
  });

test("a computer with work goes from SSH to the relay and back, and stays the same", async (t) => {
  const { accepts, f, refuses, saved } = await working(t);
  const relay = { pairing: other };
  await refuses(change(f, relay), /not paired any more/);
  // One that uses Ducky runs no agent.
  pairs(f, other, "use");
  await refuses(change(f, relay), /not paired any more/);
  f.pairings.length = 0;
  pairs(f, other);
  const joined = async () =>
    ((await f.w.get("computers")).body as ComputerList).joined;
  assert.deepEqual(await joined(), [
    { pairing: other, name: "Studio", isHere: true },
  ]);
  f.there.state.knows = undefined;
  await refuses(change(f, relay), /does not answer this way now/);
  f.there.state.knows = false;
  await refuses(change(f, relay), /another computer or another account/);
  f.there.state.knows = true;
  await accepts(change(f, relay));
  assert.deepEqual([saved().pairing, saved().ssh], [other, "linux"]);
  assert.deepEqual(await joined(), []);
  assert.equal(f.there.state.trials.at(-1)!.pairing, other);
  await accepts(change(f, { on: false, pairing: other }));
  f.there.state.knows = false;
  await refuses(change(f, { on: false }), /another computer or another/);
  f.there.state.knows = true;
  await accepts(change(f));
  assert.equal(saved().pairing, undefined);
  assert.equal(f.there.state.trials.at(-1)!.pairing, undefined);
  // From one SSH name to another, nothing can prove it.
  await refuses(change(f, { ssh: "other" }), /still has work of Ducky/);
});

test("an answer about another way does not undo a change of the same moment", async (t) => {
  const { f } = await working(t);
  pairs(f, other);
  const { knows } = f.computers;
  f.computers.knows = async (saved) => {
    f.computers.change((all) => all.map((c) => ({ ...c, name: "Changed" })));
    return knows(saved);
  };
  const { body, status } = await change(f, { pairing: other });
  assert.equal(status, 409);
  assert.match(body.error, /changed at the same time/);
  const [saved] = f.computers.saved();
  assert.deepEqual([saved.name, saved.pairing], ["Changed", undefined]);
});

test("two changes of the same moment do not share one pairing", async (t) => {
  const { f } = await working(t);
  pairs(f, other);
  const { knows } = f.computers;
  let second: Awaited<ReturnType<typeof change>> | undefined;
  f.computers.knows = async (saved) => {
    second = await f.w.post("computers", {
      ...{ name: "Another one", pairing: other, paseo: true, on: true },
    });
    return knows(saved);
  };
  const first = await change(f, { pairing: other });
  assert.equal(second!.status, 200, JSON.stringify(second!.body));
  assert.equal(first.status, 409);
  assert.match(first.body.error, /already in Ducky/);
  const users = f.computers.saved().filter((c) => c.pairing === other);
  assert.deepEqual(
    users.map((c) => c.name),
    ["Another one"],
  );
});

test("a computer that joined is added once, and is on at once", async (t) => {
  const f = await farWorld(t);
  pairs(f, other);
  const add = (more: object = {}) =>
    f.w.post("computers", {
      ...{ name: "Studio", pairing: other, on: true, paseo: true, ...more },
    });
  assert.equal((await add({ pairing: undefined })).status, 400);
  const wrong = { pairing: undefined, ssh: noSsh };
  assert.equal((await add(wrong)).status, 400);
  const { body, status } = await add();
  assert.equal(status, 200, JSON.stringify(body));
  const added = f.computers.saved().find((c) => c.id === body.id)!;
  assert.deepEqual([added.on, added.ssh], [true, noSsh]);
  const twice = await add({ name: "Another" });
  assert.equal(twice.status, 409);
  assert.match(twice.body.error, /already in Ducky/);
});

test("the version before this one still reads the settings of a joined computer", () => {
  // As it was then, with what it refuses.
  const before = z.object({
    ...{ id: computerId, name: computerName, ssh: sshName, on: z.boolean() },
    orca: z.string().min(1).optional(),
    paseo: z.literal(true).optional(),
  });
  const { pairing: _, ...rest } = joinedLinux;
  assert.deepEqual(before.parse(joinedLinux), rest);
});

test("a paired device learns no pairing, and no computer that joined", async (t) => {
  const f = await farWorld(t, {}, "paseo", { isJoined: true });
  pairs(f, other);
  const [list] = routes({
    services: f.w.services,
  } as unknown as Context);
  const ask = async (device?: Call["device"]) =>
    ((await list.answer({ device } as Call)) as Answer).body as ComputerList;
  assert.equal((await ask()).joined.length, 1);
  const phone = await ask({ id: "one", token: "two" });
  assert.deepEqual(phone.joined, []);
  assert.ok(!/pairing"|joined\.invalid/.test(JSON.stringify(phone.computers)));
});
