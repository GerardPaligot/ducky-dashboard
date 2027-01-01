import "../testing/setup.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { type Assignment } from "../shared/schema/launch.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { waitingForComputer } from "../shared/waiting.ts";
import { compare } from "./activity.ts";
import { farWorld } from "./computers/world.fixture.ts";
import { createLeaving } from "./leaving.ts";
import { awayFrom } from "./linked.ts";
import { type ToolReads } from "./orchestrators/guarded.ts";
import { type Catalog } from "./orchestrators/index.ts";
import { type Projects, type Services } from "./services.ts";
import { waits } from "./sources/cache.ts";
import { type Stores } from "./storage/index.ts";
import { createTurns } from "./workflows-agents.ts";

// What goes on while a tool of another computer is only late.

type Far = Awaited<ReturnType<typeof farWorld>>;

const slowText = "The Linux computer was too slow.";

const looks = async (f: Far, times = 2) => {
  for (let i = 0; i < times; i++) {
    f.w.pass(0.5);
    await f.w.observe();
    // A project with nothing at work is read for its page.
    await onPage(f);
  }
};

const onPage = async (f: Far) =>
  (await f.w.get("projects/" + f.w.project.id)).body as Snapshot;

// Its list was read, and the next ones are late.
async function slowWorld(t: TestContext) {
  const f = await farWorld(t);
  await f.w.read();
  f.state.slow = "paseo";
  return f;
}

// An agent on this Mac.
const agentHere = (f: Far) =>
  f.w.state.agents.push({
    ...{ id: "here", tool: "paseo", provider: "codex", title: "Here" },
    ...{ parsableTitle: "", status: "running", reusable: false },
    ...{ updatedAt: new Date().toISOString(), cwd: f.w.root, path: f.w.root },
    unread: false,
  });

// A computer that is slow, and not away.
function isOnlySlow(data: Snapshot) {
  const [shown] = data.computers!;
  assert.equal(shown.state, "ready");
  assert.deepEqual([shown.awaySince, shown.reason], [undefined, undefined]);
  assert.ok(shown.slow?.readAt);
  assert.equal(data.projects![0].outage, undefined);
  assert.deepEqual(data.errors, {});
  assert.deepEqual(waitingForComputer(data), []);
}

test("A slow computer stays ready, with its last agents", async (t) => {
  const f = await farWorld(t);
  const request = await f.start(f.onIt());
  await looks(f);
  f.state.slow = "paseo";
  await looks(f);
  const data = await f.w.read();
  isOnlySlow(data);
  assert.ok(data.agents.some((a) => a.launchId === request.requestId));
  const { body } = await f.w.get("computers");
  assert.equal(body.computers[0].state, "ready");
  assert.ok(body.computers[0].slow.readAt);
  f.state.slow = undefined;
  assert.equal((await f.w.read()).computers![0].slow, undefined);
});

test("A planned start waits for the next check of a slow computer, and keeps its place", async (t) => {
  const f = await farWorld(t);
  agentHere(f);
  await f.w.plan("here", { ...f.onIt(), workflow: undefined });
  f.w.end("here");
  await f.w.read();
  f.state.slow = "paseo";
  await looks(f, 1);
  const stateOf = async () => {
    const { state } = (await f.w.read()).plans!.list[0];
    assert.ok(state.kind === "waiting", JSON.stringify(state));
    return state;
  };
  const first = await stateOf();
  assert.equal(first.note, slowText + " Ducky tries again at the next check.");
  assert.ok(first.queue);
  assert.equal(first.queue.computer, undefined);
  await looks(f, 1);
  assert.equal((await stateOf()).queue?.since, first.queue.since);
  assert.deepEqual(f.state.started, []);
  f.state.slow = undefined;
  await looks(f);
  assert.equal(f.state.started.length, 1);
  assert.deepEqual(f.w.state.started, []);
});

test("A workflow keeps its step in a slow moment, and goes on by itself", async (t) => {
  const f = await farWorld(t);
  f.w.state.inDucky = { summary: false };
  const request = await f.start(f.onIt());
  f.write(request);
  await f.w.observe();
  const before = await f.w.at();
  const { started, sent } = f.state;
  const counts = () => [started.length, sent.length];
  const was = counts();
  f.state.slow = "paseo";
  await looks(f);
  const { state } = await f.w.run();
  assert.ok(state.kind === "waiting", JSON.stringify(state));
  assert.equal(state.away, undefined);
  assert.equal(await f.w.at(), before);
  assert.deepEqual(counts(), was);
  f.state.slow = undefined;
  f.write(request);
  await looks(f, 3);
  assert.equal(started.length, 2);
  assert.deepEqual(f.w.state.started, []);
});

test("The agent of a step works on for all that a slow list says, and its computer is not away", async () => {
  const computer = "computer-1a2b3c4d";
  const { turnOf } = createTurns({} as Services, {} as Stores);
  const turn = (row: object) =>
    turnOf(
      { computer, orchestrator: "paseo" } as Assignment,
      { away: [{ computer, tool: "paseo", ...row }] } as unknown as Catalog,
    );
  const works = { kind: "working", unread: true };
  assert.deepEqual(await turn({ reason: slowText, slow: true }), {
    ...{ ...works, note: slowText },
  });
  const reason = "The Linux computer does not answer.";
  assert.deepEqual(await turn({ reason }), {
    ...{ ...works, note: reason, away: computer },
  });
});

test("A tool that is slow for more than 2 minutes does not answer, and its work waits", async (t) => {
  const f = await farWorld(t);
  agentHere(f);
  await f.w.plan("here", { ...f.onIt(), workflow: undefined });
  f.w.end("here");
  await f.w.read();
  f.state.slow = "paseo";
  await f.w.read();
  f.w.pass(2);
  await f.w.observe();
  const data = await f.w.read();
  const [shown] = data.computers!;
  const reason = "Paseo on The Linux computer does not answer.";
  assert.deepEqual([shown.state, shown.reason], ["ready", reason]);
  assert.ok(shown.awaySince);
  assert.equal(shown.slow, undefined);
  const { state } = data.plans!.list[0];
  assert.ok(state.kind === "waiting");
  assert.equal(state.queue?.computer, f.computer);
});

test("A click while the list is late starts nothing anywhere", async (t) => {
  const f = await slowWorld(t);
  const answer = await f.w.post("launch", f.onIt());
  assert.equal(answer.status, 502);
  assert.equal(answer.body.error, slowText + " Try again.");
  assert.deepEqual([f.w.state.started, f.state.started], [[], []]);
});

// An agent there that ended, with its ID on this Mac.
async function ended(f: Far) {
  const request = await f.start(f.onIt({ workflow: undefined }));
  f.w.pass(1);
  f.set("far-" + request.requestId, { status: "done" });
  f.w.pass(1);
  return `${f.computer}_far-${request.requestId}`;
}

test("A stop whose answer is late says to check the agent, and not to try again", async (t) => {
  const f = await farWorld(t);
  const id = await ended(f);
  f.state.late = true;
  const answer = await f.w.post("action", { type: "stop", id });
  assert.equal(answer.status, 502);
  assert.equal(
    answer.body.error,
    slowText + " No confirmation from Paseo. Check the agent before retrying.",
  );
  assert.equal(f.state.stopped.length, 1);
});

test("A message whose answer is late is not confirmed, and is sent once", async (t) => {
  const f = await farWorld(t);
  const existingAgentId = await ended(f);
  f.state.late = true;
  const answer = await f.w.post("launch", {
    ...f.onIt({ existingAgentId, account: undefined }),
    workflow: undefined,
  });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  const text = JSON.stringify(answer.body);
  assert.match(text, /"status":"uncertain"/);
  assert.doesNotMatch(text, /does not answer|Try again/);
  await looks(f);
  assert.equal(f.state.sent.length, 1);
});

test("A start whose answer is late is found later, and there is one agent", async (t) => {
  const f = await farWorld(t);
  f.state.loses = "late";
  const request = await f.start(f.onIt({ workflow: undefined }));
  const found = async () =>
    (await f.w.read()).assignments!.find(
      (a) => a.requestId === request.requestId,
    )!;
  f.w.pass(6);
  await looks(f);
  assert.equal((await found()).status, "started");
  assert.deepEqual([f.state.starts, f.state.started.length], [1, 1]);
});

test("An old list shows the agent of a start, and does not confirm it", async (t) => {
  const f = await farWorld(t);
  f.state.loses = "late";
  const { requestId } = f.onIt({ workflow: undefined });
  await f.w.post("launch", { ...f.onIt(), requestId, workflow: undefined });
  // Something else read the list, and the page did not yet.
  await f.w.services.orchestrators[0].inventory();
  f.state.slow = "paseo";
  await f.w.read();
  f.state.agents.length = 0;
  f.state.slow = undefined;
  f.w.pass(0.5);
  const launch = (await f.w.read()).assignments!.find(
    (a) => a.requestId === requestId,
  );
  assert.equal(launch?.status, "uncertain");
});

test("A folder that the last list does not have is no problem of the project", async (t) => {
  const f = await farWorld(t, {}, "paseo", { bare: true });
  await looks(f);
  // The folder came after its last list.
  f.w.sql(
    "INSERT INTO checkouts VALUES (?,?,?,?,?)",
    ...[f.w.root, f.computer, `${f.computer}:${f.root}`],
    ...[`${f.computer}:${f.root}`, "1"],
  );
  f.state.slow = "paseo";
  await looks(f);
  const { outage } = (await onPage(f)).projects![0];
  assert.deepEqual([outage?.reason, outage?.blocked], [slowText, true]);
  assert.deepEqual(problems(f), []);
});

// The saved problems of the projects. An old list starts and ends none.
const problems = (f: Far) => {
  const db = new DatabaseSync(f.w.dbPath, { readOnly: true });
  try {
    return db
      .prepare("SELECT tool FROM projectProblems ORDER BY tool")
      .all()
      .map((row) => row.tool);
  } finally {
    db.close();
  }
};

test("An old list that lacks the project in one tool starts no problem, and ends none", async (t) => {
  const f = await farWorld(t);
  await f.start(f.onIt());
  f.state.projects.paseo = [];
  await looks(f);
  const forget = () => f.w.sql("DELETE FROM projectProblems");
  assert.deepEqual(problems(f), ["paseo"]);
  f.state.slow = "paseo";
  forget();
  await looks(f);
  assert.deepEqual(problems(f), []);
  f.state.slow = undefined;
  await looks(f);
  assert.deepEqual(problems(f), ["paseo"]);
});

test("An old list says nothing about the origin of the project", async (t) => {
  const f = await farWorld(t);
  await looks(f);
  f.there.repositories.git.originUrl = async () =>
    "git@github.com:example/other.git";
  f.state.slow = "paseo";
  await looks(f);
  assert.deepEqual(problems(f), []);
  f.state.slow = undefined;
  await looks(f);
  assert.deepEqual(problems(f), [""]);
  f.there.repositories.git.originUrl = async () =>
    "git@github.com:example/app.git";
  f.state.slow = "paseo";
  await looks(f);
  assert.deepEqual(problems(f), [""]);
  f.state.slow = undefined;
  await looks(f);
  assert.deepEqual(problems(f), []);
});

test("An old list says nothing about a folder where the project does not run now", async (t) => {
  const f = await farWorld(t, {}, "paseo", { runs: false });
  await looks(f);
  f.there.repositories.git.originUrl = async () =>
    "git@github.com:example/other.git";
  f.state.slow = "paseo";
  await looks(f);
  assert.deepEqual(problems(f), []);
  f.state.slow = undefined;
  await looks(f);
  assert.deepEqual(problems(f), [f.computer]);
});

test("A slow computer without a last list counts before one that has it", () => {
  const computer = "computer-1a2b3c4d";
  const row = { computer, reason: slowText, slow: true } as const;
  const away: Catalog["away"] = [
    { ...row, tool: "paseo", at: new Date(0).toISOString() },
    { ...row, tool: "orca" },
  ];
  assert.equal(awayFrom({ away }, computer)?.tool, "orca");
});

test("A new message to an agent does not rest because an old list says so", async (t) => {
  const f = await farWorld(t);
  const existingAgentId = await ended(f);
  await looks(f);
  const { workflow: _, ...message } = f.onIt({ existingAgentId });
  const answer = await f.w.post("launch", { ...message, account: undefined });
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  f.state.slow = "paseo";
  await looks(f);
  const { requestId } = message;
  const sent = (await f.w.read()).assignments!.find(
    (a) => a.requestId === requestId,
  );
  assert.equal(sent?.rests, undefined);
});

test("The checks that can start something wait longer for a list, and the page does not", async (t) => {
  const f = await farWorld(t);
  agentHere(f);
  await f.w.plan("here", { ...f.onIt(), workflow: undefined });
  f.w.end("here");
  const [tool] = f.w.services.orchestrators;
  const { inventory } = tool;
  const asked: (boolean | undefined)[] = [];
  tool.inventory = (...args) => {
    asked.push(waits.getStore()?.patient);
    return inventory(...args);
  };
  await looks(f, 1);
  assert.ok(asked.includes(true));
  asked.length = 0;
  f.w.pass(1);
  await f.w.read();
  assert.ok(asked.length && !asked.includes(true));
});

test("What a tool that leaves a project listed last does not grow while it is slow", () => {
  const computer = "computer-1a2b3c4d";
  const agents = [{ id: computer + "_one", orchestrator: "paseo" }];
  const catalog = {
    ...{ agents, errors: [], older: [] },
    away: [
      ...[{ computer, tool: "paseo", reason: slowText, slow: true, at: "" }],
    ],
  } as unknown as Catalog;
  catalog.away[0].at = new Date(0).toISOString();
  const projects = { list: () => [] } as unknown as Projects;
  const { lastSeen, settleLeaving } = createLeaving(
    projects,
    () => () => new Set(),
  );
  const tools = [{ id: "paseo" }] as ToolReads[];
  for (const at of [1, 2, 3]) settleLeaving(tools, catalog, at);
  assert.equal(lastSeen.get("paseo")!.agents.length, 1);
});

for (const [slow, silent, says] of [
  ["paseo", "orca", /Orca/],
  ["orca", "paseo", /Paseo/],
] as const)
  test(`A silent tool blocks the project while ${slow} is only slow`, async (t) => {
    const f = await farWorld(t, {}, slow);
    await onPage(f);
    Object.assign(f.state, { slow, silent });
    const { outage } = (await onPage(f)).projects![0];
    assert.equal(outage?.blocked, true);
    assert.match(outage!.reason, says);
  });

test("The news of this Mac goes on during a slow list, and the slow computer has none", async (t) => {
  const f = await farWorld(t);
  agentHere(f);
  const request = await f.start(f.onIt({ workflow: undefined }));
  await looks(f);
  const news = async (before: Parameters<typeof compare>[0]) =>
    compare(before, await f.w.read(), f.w.services.readPRState, []);
  const { seen } = await news(undefined);
  f.state.slow = "paseo";
  await f.w.observe();
  // It ends there too, and nobody can know it yet.
  f.set("far-" + request.requestId, { status: "failed", unread: true });
  f.w.end("here");
  await f.w.observe();
  const { found } = await news(seen);
  assert.deepEqual(
    found.map((n) => n.title),
    ["Here"],
  );
  isOnlySlow(await f.w.read());
});

test("A slow moment between two checks is no news", async (t) => {
  const f = await farWorld(t);
  await f.start(f.onIt({ workflow: undefined }));
  await looks(f);
  let seen: Parameters<typeof compare>[0];
  for (const slow of [undefined, "paseo", undefined] as const) {
    f.state.slow = slow;
    await looks(f);
    const { readPRState } = f.w.services;
    const next = await compare(seen, await f.w.read(), readPRState, []);
    assert.deepEqual(next.found, []);
    seen = next.seen;
  }
});

test("What rests on this Mac is known while a list is always late", async (t) => {
  const f = await farWorld(t);
  const here = await f.start(f.w.approved());
  const there = await f.start(f.onIt({ workflow: undefined }));
  await looks(f);
  f.state.slow = "paseo";
  const id = "agent-" + here.requestId;
  const launchOf = async (requestId: string) =>
    (await f.w.read()).assignments!.find((a) => a.requestId === requestId)!;
  f.w.end(id);
  f.set("far-" + there.requestId, { status: "waiting" });
  await looks(f);
  assert.equal((await launchOf(here.requestId)).rests, true);
  assert.equal((await launchOf(there.requestId)).waitsForYou, undefined);
  f.w.set(id, { status: "waiting" });
  await looks(f);
  assert.equal((await launchOf(here.requestId)).waitsForYou, true);
});
