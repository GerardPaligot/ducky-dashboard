import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { join } from "node:path";
import { setImmediate as breathe } from "node:timers/promises";
import { type AddressInfo } from "node:net";
import { folder } from "../testing/folder.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { toolName } from "../shared/tool-names.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { WithoutChat, type FoundTool } from "./orchestrators/tools.ts";
import { readAccounts } from "./launch-accounts.ts";
import { createDucky } from "./server.ts";
import { fakeServices } from "./services.fixture.ts";
import { openToolList } from "./storage/tool-list.ts";
import { createToolReader } from "./tools.ts";

const sample = { orchestrator: "orca", provider: "sample" } as const;

function reading(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-05-01") });
  const path = join(folder("tools"), "ducky.sqlite");
  const state = {
    reads: 0,
    // Orca answers after this.
    slow: undefined as Promise<void> | undefined,
    tools: [{ id: "sample", name: "Sample Tool" }] as FoundTool[] | Error,
  };
  const orca = {
    id: "orca" as OrchestratorId,
    async tools() {
      state.reads++;
      await state.slow;
      if (state.tools instanceof Error) throw state.tools;
      return state.tools;
    },
  } as Orchestrator;
  const open = () => {
    const store = openToolList(path);
    t.after(() => store.close());
    return createToolReader({ orchestrators: [orca] }, store);
  };
  const pass = (minutes: number) => t.mock.timers.tick(minutes * 60_000);
  return { open, orca, pass, reader: open(), state };
}

test("The tools are read once a minute at most, and callers share a read", async (t) => {
  const { pass, reader, state } = reading(t);
  await Promise.all([reader.list("orca"), reader.ready(), reader.ready()]);
  assert.deepEqual(await reader.list("orca"), [
    { id: "sample", name: "Sample Tool", problem: undefined },
  ]);
  assert.equal(state.reads, 1);
  assert.equal(toolName(sample), "Sample Tool");
  pass(1);
  await reader.list("orca");
  assert.equal(state.reads, 2);
});

test("A tool is missing only when its orchestrator says so", async (t) => {
  const { pass, reader, state } = reading(t);
  const next = async (tools: FoundTool[] | Error) => {
    state.tools = tools;
    pass(1);
    await reader.refresh("orca");
    return reader.missing(sample)?.reason;
  };
  // Nobody asked yet.
  assert.equal(reader.missing(sample)?.reason, undefined);
  assert.equal(await next([{ id: "sample", name: "Sample Tool" }]), undefined);
  assert.equal(
    await next([]),
    // The name that it had.
    "Orca does not have Sample Tool now. Install it or turn it on there, or choose another tool.",
  );
  assert.equal(await next(Error("private")), undefined);
  await assert.rejects(reader.list("orca"));
  const unread = { id: "sample", name: "Sample Tool", unread: true } as const;
  assert.equal(await next([unread]), undefined);
  // The page says no more than the server, so it needs to know that nobody could tell.
  assert.deepEqual(await reader.list("orca"), [
    { ...unread, problem: undefined },
  ]);
  // Nothing could store this one.
  assert.ok(await next([{ id: "a tool", name: "Tool" }]));
  assert.deepEqual(await reader.list("orca"), []);
});

test("A list that failed is read again at once, and only the first read delays the starts", async (t) => {
  const { open, pass, reader, state } = reading(t);
  state.tools = Error("private");
  await assert.rejects(reader.list("orca"));
  state.tools = [];
  assert.deepEqual(await reader.list("orca"), []);
  assert.equal(state.reads, 2);
  // Nobody knows anything yet, so the first check waits for the answer.
  const later = open();
  const answers = () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    state.slow = promise;
    return resolve;
  };
  const first = answers();
  let isReady = false;
  const ready = later.ready().then(() => (isReady = true));
  await breathe();
  assert.ok(!isReady);
  first();
  await ready;
  assert.ok(later.missing(sample)?.reason);
  state.tools = [{ id: "sample", name: "Sample Tool" }];
  pass(1);
  const second = answers();
  await later.ready();
  assert.ok(later.missing(sample)?.reason);
  second();
  await later.refresh("orca");
  assert.equal(later.missing(sample)?.reason, undefined);
  // What Ducky learned does not count while nobody can say what this tool is.
  later.learnFrom(sample, new WithoutChat("old"));
  state.tools = [{ id: "sample", name: "Sample Tool", unread: true }];
  pass(1);
  await later.refresh("orca");
  assert.equal(later.missing(sample)?.reason, undefined);
});

test("The accounts are read with the list of a known tool, and after it for another one", async (t) => {
  const { orca, pass, reader, state } = reading(t);
  let asked = 0;
  const active = { id: "one", name: "One", usable: true };
  orca.accounts = async () => {
    asked++;
    return [active];
  };
  const read = async (wanted: number) => {
    const before = asked;
    const { promise, resolve } = Promise.withResolvers<void>();
    state.slow = promise;
    const answer = readAccounts(reader, orca, sample.provider);
    await breathe();
    assert.equal(asked - before, wanted);
    resolve();
    return answer;
  };
  // Nobody knows the tools yet.
  assert.deepEqual(await read(0), [active]);
  pass(1);
  assert.deepEqual(await read(1), [active]);
  state.tools = [];
  pass(1);
  const gone = await read(1);
  assert.ok(!Array.isArray(gone));
  assert.equal(gone.status, 409);
  assert.match(gone.body.error, /does not have Sample Tool now/);
  pass(1);
  await read(0);
  assert.equal(asked, 3);
});

test("A learned problem stays after a restart, until the owner checks again", async (t) => {
  const { open, pass, reader, state } = reading(t);
  await reader.ready();
  for (const [why, says] of [
    [
      "terminal",
      "Orca can only open Sample Tool in a terminal, so Ducky cannot read its answers.",
    ],
    ["old", "Sample Tool is too old for a chat in Orca. Update it."],
    [
      "runtime",
      "The chat of Sample Tool is not installed in Orca. Open a new chat there to install it.",
    ],
  ] as const) {
    reader.learnFrom(sample, new WithoutChat(why));
    assert.equal(reader.missing(sample)?.reason, says);
  }
  const later = open();
  await later.ready();
  assert.match(later.missing(sample)!.reason, /is not installed/);
  const [shown] = await later.list("orca");
  assert.equal(shown.problem, later.missing(sample)?.reason);
  const { reads } = state;
  await later.again(sample);
  assert.equal(state.reads, reads + 1);
  assert.equal(later.missing(sample)?.reason, undefined);
  // One that was removed and came back can have a chat.
  later.learnFrom(sample, new WithoutChat("old"));
  for (const tools of [[], [{ id: "sample", name: "Sample Tool" }]]) {
    state.tools = tools;
    pass(1);
    await later.refresh("orca");
  }
  assert.equal(later.missing(sample)?.reason, undefined);
});

test("A check of the form never stands for the skill of a task service", async (t) => {
  const { orca, reader } = reading(t);
  const asked: string[][] = [];
  orca.skills = async ({ names }) => {
    asked.push(names);
    return names.map((name) => (name === "service" ? "missing" : "there"));
  };
  const where = { computer: "linux" as const, root: "/srv/demo" };
  const skill = "workbench:build";
  assert.equal(await reader.lacking(sample, { ...where, skill }), undefined);
  // The start looks for both, and what is there is not asked again.
  const start = { ...where, skill, skills: ["service"] };
  assert.match(
    (await reader.lacking(sample, start))!.reason,
    /does not have the skill service/,
  );
  assert.deepEqual(asked, [[skill], [skill, "service"]]);
  orca.skills = async ({ names }) => {
    asked.push(names);
    return names.map(() => "there");
  };
  for (const more of [start, start, { ...where, skill }])
    assert.equal(await reader.lacking(sample, more), undefined);
  assert.equal(asked.length, 3);
});

test("Only a start that follows the harness of now is told to change it", async (t) => {
  const { orca, reader } = reading(t);
  await reader.refresh("orca");
  const where = { root: "/srv/demo", skill: "workbench:build" };
  for (const [found, does] of [
    ["missing", "Install it"],
    ["off", "Turn it on"],
    ["noSkill", "Update it"],
    ["unknown", "pdate Ducky"],
  ] as const) {
    orca.skills = async () => [found];
    for (const kept of [false, true]) {
      const { reason } = (await reader.lacking(sample, { ...where, kept }))!;
      assert.ok(reason.includes(does), reason);
      assert.equal(/change the harness/i.test(reason), !kept, reason);
      // The other one asked last, and each one still has its own words.
      await reader.lacking(sample, { ...where, kept: !kept });
      assert.equal(reader.missing(sample, { ...where, kept })?.reason, reason);
    }
  }
});

test("The page reads the tools of an orchestrator, and checks one again", async (t) => {
  let answer: () => Promise<FoundTool[]> = async () => [
    { id: "sample", name: "Sample Tool" },
  ];
  const orca = {
    id: "orca",
    inventory: async () => null,
    tools: () => answer(),
  } as Partial<Orchestrator> as Orchestrator;
  const { local } = createDucky({ ...fakeServices, orchestrators: [orca] });
  local.listen(0, "127.0.0.1");
  await once(local, "listening");
  t.after(() => local.close());
  const origin = `http://127.0.0.1:${(local.address() as AddressInfo).port}`;
  const { csrf } = await (await fetch(origin + "/api/snapshot")).json();
  const get = (orchestrator: string) =>
    fetch(`${origin}/api/tools?orchestrator=${orchestrator}`);
  const post = (body: unknown, token = csrf) =>
    fetch(origin + "/api/tools", {
      method: "POST",
      headers: {
        ...{ "Content-Type": "application/json", Origin: origin },
        "X-Ducky-Token": token,
      },
      body: JSON.stringify(body),
    });
  const tools = [{ id: "sample", name: "Sample Tool" }];
  assert.deepEqual(await (await get("orca")).json(), { tools });
  for (const other of ["paseo", "none"])
    assert.equal((await get(other)).status, 400);
  assert.equal((await post(sample, "")).status, 403);
  assert.equal((await post({ orchestrator: "orca" })).status, 400);
  assert.equal((await post({ ...sample, other: true })).status, 400);
  assert.deepEqual(await (await post(sample)).json(), { tools });
  answer = () => Promise.reject(Error("me@example.com"));
  const refused = await post(sample);
  assert.equal(refused.status, 502);
  assert.match(
    (await refused.json()).error,
    /could not read the tools of Orca/,
  );
  assert.equal((await get("orca")).status, 502);
});
