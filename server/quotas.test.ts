import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";
import { checkState, lastCheck } from "../shared/final.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import {
  type Quota,
  type QuotaLimit,
  type Quotas,
  type QuotaWindow,
} from "../shared/schema/quotas.ts";
import { type OrchestratorId } from "../shared/schema/tools.ts";
import { runItem } from "../shared/workflows-words.ts";
import {
  answer,
  back,
  checkers,
  merge,
  written as finished,
} from "./final.fixture.ts";
import { type Catalog, type Orchestrator } from "./orchestrators/index.ts";
import { createQuotas } from "./quotas.ts";
import { leadWorld, step } from "./roadmaps.fixture.ts";
import { createSlots } from "./slots.ts";
import { createFailureLog } from "./sources/problems.ts";
import { openStores } from "./storage/index.ts";
import { openQuotas } from "./storage/quotas.ts";
import {
  automatic,
  minute,
  review,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const day = 24 * 60;

// The tools say this about the account "codex", or about another one.
function use(
  w: World,
  used: number,
  resetsIn = 60,
  {
    account = "codex",
    kind = "session",
    tool = w.tool,
  }: {
    account?: string;
    kind?: QuotaWindow["kind"];
    tool?: OrchestratorId;
  } = {},
) {
  const known = w.state.quotas[tool];
  const resetsAt = new Date(Date.now() + resetsIn * minute).toISOString();
  w.state.quotas[tool] = [
    ...(Array.isArray(known) ? known.filter((q) => q.account !== account) : []),
    {
      ...{ provider: "codex", account, at: new Date().toISOString() },
      windows: [{ kind, used, resetsAt }],
    },
  ];
  return resetsAt;
}

// A minute later.
async function look(w: World, minutes = 1) {
  w.pass(minutes);
  await w.observe();
}

const setLimit = (w: World, account: QuotaLimit) =>
  w.limit({ type: "account", account });

const isStarted = (w: World, { requestId }: { requestId: string }) =>
  w.state.started.some((s) => s.requestId === requestId);

// Each one has its own task, because a plan asks when somebody is on its task.
const plan = (w: World, after: string, account = "codex") =>
  w.plan(after, {
    ...w.approved({ account, bot: undefined, taskId: w.addTask() }),
    workflow: undefined,
  });

async function planned(t: TestContext, tool?: OrchestratorId) {
  const w = await world(t, automatic, tool);
  const request = await plan(w, "before");
  return { w, request };
}

async function stateOf(w: World, { requestId }: ApprovedLaunch) {
  const { plans, workflows } = await w.read();
  return [...plans!.list, ...workflows!.runs].find((r) => r.id === requestId)!
    .state;
}

async function waitOf(w: World, request: ApprovedLaunch) {
  const state = await stateOf(w, request);
  assert.ok(state.kind === "waiting", JSON.stringify(state));
  return state;
}

const told = async (w: World) =>
  (await w.read()).activity!.filter((a) => a.kind === "quota-waiting");

const note = (used: number, tool = "Paseo", window = "session") =>
  `The Codex account in ${tool} used ${used}% of its limit for the ${window}.`;

for (const tool of ["paseo", "orca"] as const)
  test(`A planned start waits for its account in ${tool} and goes on after the reset, also when the tool is silent since`, async (t) => {
    const { w, request } = await planned(t, tool);
    const until = use(w, 90, 60);
    w.end("before");
    await look(w);
    const { note: reason, queue } = await waitOf(w, request);
    assert.equal(reason, note(90, tool === "orca" ? "Orca" : "Paseo"));
    assert.equal(queue!.by, undefined);
    assert.deepEqual(queue!.account, {
      ...{ orchestrator: tool, provider: "codex", account: "codex", until },
    });
    w.state.quotas[tool] = Error("private");
    await look(w, 50);
    assert.ok(!isStarted(w, request));
    // Its age says that it is old.
    const { accounts } = (await w.get("quotas")).body as Quotas;
    assert.equal(accounts.length, 1);
    assert.ok(Date.parse(accounts[0].at) < Date.now() - 50 * minute);
    await look(w, 10);
    assert.ok(isStarted(w, request));
  });

test("Work starts below the limit, without a number, and without a limit", async (t) => {
  for (const [used, limit] of [
    [89.9, 90],
    [undefined, 90],
    [95, 96],
    [100, "none"],
  ] as const) {
    const { w, request } = await planned(t);
    if (used !== undefined) use(w, used);
    else w.state.quotas.paseo = Error("private");
    await setLimit(w, limit);
    w.end("before");
    await look(w);
    assert.ok(isStarted(w, request), `${used} of ${limit}`);
    t.mock.timers.reset();
  }
});

test("A new limit applies at the next check, and stays after a restart", async (t) => {
  const { w, request } = await planned(t);
  use(w, 92);
  w.end("before");
  await look(w);
  assert.ok(!isStarted(w, request));
  await setLimit(w, 95);
  await w.restart();
  assert.equal((await w.read()).limits!.account, 95);
  await look(w);
  assert.ok(isStarted(w, request));
});

test("The tools are asked once a minute at most", async (t) => {
  const { w } = await planned(t);
  await look(w);
  use(w, 10);
  const read = async () => ((await w.get("quotas")).body as Quotas).accounts;
  assert.deepEqual(await read(), []);
  w.pass(1);
  assert.equal((await read())[0].windows[0].used, 10);
});

test("A click starts an agent with an account that is over", async (t) => {
  const { w, request } = await planned(t);
  use(w, 99);
  w.end("before");
  await look(w);
  assert.ok(!isStarted(w, request));
  const now = { type: "start", id: request.requestId };
  assert.equal((await w.post("plans", now)).status, 200);
  assert.ok(isStarted(w, request));
  const other = await w.launch(w.approved({ taskId: w.addTask() }));
  assert.ok(isStarted(w, other));
});

test("A start that waits for its account holds back no other one, and keeps its rank for after the reset", async (t) => {
  const w = await world(t, automatic);
  w.state.otherAccounts = ["second"];
  await w.limit({ type: "mac", running: 1 });
  use(w, 99, 60);
  const first = await plan(w, "before");
  w.end("before");
  await look(w);
  // Never refused before, so it counts all that wait.
  const other = await plan(w, "later", "second");
  w.end("later");
  await look(w);
  assert.ok(isStarted(w, other));
  assert.ok(!isStarted(w, first));
  const younger = await plan(w, "last", "second");
  w.end("last");
  await look(w);
  assert.equal((await waitOf(w, younger)).queue!.by, "mac");
  w.pass(60);
  w.end(w.agent(other.requestId));
  await w.observe();
  assert.ok(isStarted(w, first));
  assert.ok(!isStarted(w, younger));
  w.end(w.agent(first.requestId));
  await look(w);
  assert.ok(isStarted(w, younger));
});

test("A pause says that it holds the start back before the account does", async (t) => {
  const { w, request } = await planned(t);
  use(w, 99);
  await w.post("plans", { type: "pause", paused: true });
  w.end("before");
  await look(w);
  const { queue } = await waitOf(w, request);
  assert.deepEqual([queue!.by, queue!.account], ["switch", undefined]);
});

test("An account that is over when the turn of a start comes in Orca holds it back", async (t) => {
  const { w, request } = await planned(t, "orca");
  w.state.queue = async () => {
    use(w, 99);
    w.pass(1);
    await w.get("quotas");
  };
  w.end("before");
  await w.observe();
  assert.ok(!isStarted(w, request));
  assert.ok((await waitOf(w, request)).queue!.account);
  w.state.queue = undefined;
  await look(w, 60);
  assert.ok(isStarted(w, request));
});

test("A plan that waits a month for its account still starts, also when it then waits for a place", async (t) => {
  const { w, request } = await planned(t);
  w.state.otherAccounts = ["second"];
  await w.limit({ type: "mac", running: 1 });
  use(w, 100, 25 * day, { kind: "month" });
  w.end("before");
  await look(w);
  assert.equal((await waitOf(w, request)).note, note(100, "Paseo", "month"));
  await look(w, 20 * day);
  assert.ok((await waitOf(w, request)).queue!.account);
  // Another agent has the only place at the reset.
  const busy = await plan(w, "other", "second");
  w.end("other");
  await look(w);
  assert.ok(isStarted(w, busy));
  await look(w, 6 * day);
  await look(w);
  assert.equal((await waitOf(w, request)).queue!.by, "mac");
  w.end(w.agent(busy.requestId));
  await look(w);
  assert.ok(isStarted(w, request));
});

test("The time that a plan waits for a place counts in its 14 days", async (t) => {
  const { w, request } = await planned(t);
  await w.limit({ type: "mac", running: 1 });
  await plan(w, "other");
  w.end("other");
  await look(w);
  w.end("before");
  await look(w, 13 * day);
  assert.equal((await waitOf(w, request)).queue!.by, "mac");
  await look(w, 2 * day);
  const state = await stateOf(w, request);
  assert.ok(state.kind === "stopped", JSON.stringify(state));
  assert.match(state.reason, /14 days/);
});

test("The 14 days of a plan start again when its account holds it back no more", async (t) => {
  const { w, request } = await planned(t);
  use(w, 100, 20 * day, { kind: "month" });
  w.end("before");
  await look(w);
  await look(w, 18 * day);
  assert.ok((await waitOf(w, request)).queue!.account);
  // Whatever holds it back since, such as the switch or a tool that is silent.
  await w.post("plans", { type: "pause", paused: true });
  await look(w, 4 * day);
  assert.equal((await waitOf(w, request)).queue!.by, "switch");
  await w.post("plans", { type: "pause", paused: false });
  w.state.down = [w.tool];
  await look(w, 4 * day);
  await waitOf(w, request);
  await look(w, 9 * day);
  await waitOf(w, request);
  await look(w, 2 * day);
  const state = await stateOf(w, request);
  assert.ok(state.kind === "stopped", JSON.stringify(state));
  assert.match(state.reason, /14 days/);
});

test("A plan that waited weeks for its account, then asks about another agent, can still wait for that one", async (t) => {
  const w = await world(t, automatic);
  w.state.otherAccounts = ["second"];
  await w.limit({ type: "mac", running: "none" });
  use(w, 100, 20 * day, { kind: "month" });
  const request = await plan(w, "before");
  w.end("before");
  await look(w);
  await look(w, 19 * day);
  assert.ok((await waitOf(w, request)).queue!.account);
  const { taskId } = request;
  const mine = await w.launch({
    ...w.approved({ account: "second", bot: undefined, taskId }),
    workflow: undefined,
  });
  await look(w, 2 * day);
  const asked = await stateOf(w, request);
  assert.ok(asked.kind === "stopped" && "asks" in asked && asked.asks);
  const wait = { type: "wait", id: request.requestId };
  assert.equal((await w.post("plans", wait)).status, 200);
  await look(w);
  await waitOf(w, request);
  w.end(w.agent(mine.requestId));
  await look(w);
  assert.ok(isStarted(w, request));
});

test("A step of a plan of the Chief of Staff waits, and is told as that plan", async (t) => {
  const l = await leadWorld(t);
  const { w } = l;
  use(w, 95);
  w.pass(1);
  await l.run([step(1)]);
  const { state } = await l.step(1);
  assert.ok(state.kind === "waiting" && state.queue?.account);
  const [news, ...others] = await told(w);
  assert.deepEqual(others, []);
  assert.equal(news.item, "Roadmap:" + (await l.approved())!.id);
  assert.deepEqual([news.title, news.detail], ["Issue 1", note(95)]);
  await look(w, 60);
  assert.equal(await l.states(), "1 working");
});

test("Reviewers with another account start, and the others say why they wait", async (t) => {
  const w = await world(t, automatic);
  w.state.otherAccounts = ["second"];
  const [, second] = await w.hire(3);
  Object.assign(second, {
    settings: { ...second.settings, account: "second" },
  });
  await w.post("bots", { type: "save", bots: [second] });
  await w.limit({ type: "mac", running: "none" });
  const request = await w.launch(w.approved());
  w.write(request);
  w.openPull(request);
  use(w, 91, 20 * day, { kind: "month" });
  await look(w);
  const [one, two, three] = request.workflow!.review!;
  assert.deepEqual(
    [one, two, three].map((r) => isStarted(w, r)),
    [false, true, false],
  );
  const state = await waitOf(w, request);
  assert.ok("step" in state && state.step === "review");
  assert.equal(state.note, note(91, "Paseo", "month"));
  w.end(review(request, 1));
  await look(w, 16 * day);
  assert.ok((await waitOf(w, request)).queue!.account);
  await look(w, 5 * day);
  assert.ok(isStarted(w, one) && isStarted(w, three));
  // The time that it waited is no reason to stop during the reviews.
  await look(w);
  assert.equal((await waitOf(w, request)).note, undefined);
});

test("Reviewers can wait for a place and for an account, and one with a place counts as waiting", async (t) => {
  const w = await world(t, automatic);
  w.state.otherAccounts = ["second"];
  const [, second] = await w.hire(2);
  Object.assign(second, {
    settings: { ...second.settings, account: "second" },
  });
  await w.post("bots", { type: "save", bots: [second] });
  const busy = await plan(w, "before", "second");
  w.end("before");
  await look(w);
  assert.ok(isStarted(w, busy));
  await w.limit({ type: "mac", running: 1 });
  const request = await w.launch(w.approved());
  w.write(request);
  w.openPull(request);
  use(w, 99, day);
  await look(w);
  const [one, two] = request.workflow!.review!;
  assert.equal((await waitOf(w, request)).queue!.by, "mac");
  const younger = await plan(w, "later", "second");
  w.end("later");
  await look(w);
  w.end(w.agent(busy.requestId));
  await look(w);
  assert.ok(isStarted(w, two));
  assert.ok(!isStarted(w, one) && !isStarted(w, younger));
  assert.ok((await waitOf(w, request)).queue!.account);
  // Only the account holds the first one back now.
  w.end(review(request, 1));
  await look(w);
  assert.ok(isStarted(w, younger));
});

test("A reviewer whose tool is silent keeps no place, also when another one waits for its account", async (t) => {
  const w = await world(t, automatic);
  const [, second] = await w.hire(2);
  const inOrca = { ...second.settings, orchestrator: "orca" as const };
  Object.assign(second, { settings: inOrca });
  await w.post("bots", { type: "save", bots: [second] });
  use(w, 99, day);
  const older = await w.launch(w.approved());
  w.write(older);
  w.openPull(older);
  w.state.down = ["orca"];
  await look(w);
  await look(w);
  assert.ok((await waitOf(w, older)).queue!.account);
  const stores = openStores(w.dbPath);
  const slots = createSlots(stores);
  await w.limit({ type: "mac", running: 1 });
  const catalog = {
    ...{ agents: [], working: [], errors: ["orca"], absent: [] },
  } as unknown as Catalog;
  const younger = {
    ...{ id: uuid(1), owner: uuid(1), sourceId: w.root },
    computer: undefined,
    launcher: { ...inOrca, bot: undefined },
  };
  // The first refusal counts everybody that waits. The next ones do not.
  assert.equal(slots.held(catalog, younger)?.by, "mac");
  const later = await plan(w, "before");
  stores.plans.setState(later.requestId, {
    kind: "waiting",
    queue: { since: new Date().toISOString(), by: "mac" },
  });
  assert.equal(
    slots.held(catalog, { ...younger, id: uuid(2), owner: later.requestId }),
    undefined,
  );
  stores.close();
});

test("A message to the author waits for the account of its agent", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  use(w, 95, 60);
  await look(w);
  assert.equal(w.state.sent.length, 0);
  assert.ok((await waitOf(w, request)).queue!.account);
  await look(w, 60);
  assert.equal(w.state.sent.length, 1);
});

test("A fix by the author waits for the account of its agent, a fix by a bot for its own", async (t) => {
  for (const fix of [undefined, uuid(3)]) {
    const w = await world(t, {
      ...{ ...automatic, fix: fix ?? "author" },
    });
    const request = await w.reviewing();
    w.state.threads.push(thread(501));
    w.end(review(request));
    use(w, 95, 60);
    w.pass(3);
    const before = w.state.started.length + w.state.sent.length;
    await w.observe();
    const state = await waitOf(w, request);
    assert.ok("step" in state && state.step === "fix" && state.queue!.account);
    await look(w, 60);
    assert.equal(w.state.started.length + w.state.sent.length, before + 1);
    t.mock.timers.reset();
  }
});

// The reset is days away, and GitHub thinks again about the pull request meanwhile.
test("A final check waits for days, then starts", async (t) => {
  const w = await finished(t);
  use(w, 95, 20 * day, { kind: "month" });
  await look(w);
  assert.equal(checkers(w).length, 0);
  const { queue } = await waitOf(w, w.request);
  assert.ok(queue!.account);
  for (const pull of [
    { conflicts: undefined },
    { conflicts: undefined },
    { conflicts: false, ci: "pending" as const },
    { ci: "pending" as const },
    { ci: "passed" as const },
  ]) {
    w.pull(pull);
    await look(w, 3);
    assert.equal(await w.at(), "waiting final");
    await w.restart();
  }
  await look(w, 10 * day);
  w.pull({ conflicts: undefined });
  await look(w);
  assert.equal(await w.at(), "waiting final");
  w.pull({ conflicts: false });
  await look(w, 6 * day);
  const waiting = await waitOf(w, w.request);
  assert.deepEqual(
    [waiting.queue!.since, !!waiting.queue!.account],
    [queue!.since, true],
  );
  assert.equal(checkers(w).length, 0);
  await look(w, 5 * day);
  assert.equal(checkers(w).length, 1);
  assert.deepEqual((await w.run()).checks!.length, 1);
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("The work that a final check sends back waits for days, then goes to the author", async (t) => {
  const w = await finished(t);
  await w.observe();
  await answer(w, { ...back, reason: "A test is missing." });
  use(w, 95, 6 * day, { kind: "week" });
  await look(w);
  assert.equal(w.state.sent.length, 0);
  assert.equal((await waitOf(w, w.request)).note, note(95, "Paseo", "week"));
  const state = async () => checkState(lastCheck(await w.run())!).kind;
  assert.equal(await state(), "sent");
  await look(w, 5 * day);
  assert.equal(await state(), "sent");
  assert.equal(w.state.sent.length, 0);
  await look(w, day);
  assert.equal(w.state.sent.length, 1);
  assert.match(w.state.sent[0].prompt, /A test is missing/);
});

test("A merge uses no account", async (t) => {
  const w = await finished(t);
  await w.observe();
  await answer(w, merge);
  use(w, 100);
  await look(w);
  assert.equal(w.state.merges.length, 1);
});

test("The owner hears once of an account until its reset, also after a restart", async (t) => {
  const w = await world(t, automatic);
  const request = await w.launch();
  w.write(request);
  use(w, 95, 60);
  await look(w);
  const other = await plan(w, "before");
  w.end("before");
  await look(w);
  assert.ok((await waitOf(w, other)).queue!.account);
  const [news, ...others] = await told(w);
  assert.deepEqual(others, []);
  assert.deepEqual(
    [news.item, news.title, news.detail],
    [runItem(request.requestId), "Issue 1", note(95)],
  );
  await w.restart();
  // The tool moves the reset a little.
  const [known] = w.state.quotas.paseo as { windows: QuotaWindow[] }[];
  known.windows[0].resetsAt = new Date(
    Date.parse(known.windows[0].resetsAt!) + 5000,
  ).toISOString();
  await look(w, 10);
  assert.equal((await told(w)).length, 1);
  await look(w, 60);
  assert.equal(w.state.sent.length, 1);
  assert.equal((await told(w)).length, 1);
  // Another session is used up.
  await look(w, 60);
  use(w, 97, 60);
  const third = await plan(w, "third");
  w.end("third");
  await look(w);
  assert.ok((await waitOf(w, third)).queue!.account);
  assert.equal((await told(w)).length, 2);
});

test("The email of an account is nowhere", async (t) => {
  const w = await world(t, automatic);
  w.state.otherAccounts = ["second"];
  use(w, 99, 60, { account: "second" });
  const request = await plan(w, "before", "second");
  w.end("before");
  const lines: string[] = [];
  t.mock.method(process.stderr, "write", (line: string) => {
    lines.push(line);
    return true;
  });
  await look(w);
  assert.ok((await waitOf(w, request)).queue!.account);
  for (const seen of [await w.read(), (await w.get("quotas")).body, lines])
    assert.doesNotMatch(JSON.stringify(seen), /@example\.com/);
});

test("Without an account in the approved launch, the default of the project counts", () => {
  const stores = openStores();
  const slots = createSlots(stores);
  const ref = { orchestrator: "orca", provider: "claude" } as const;
  stores.quotas.remember([
    {
      ...{ ...ref, account: "one", at: new Date().toISOString() },
      windows: [{ kind: "week", used: 100 }],
    },
  ]);
  const catalog = {
    ...{ agents: [], working: [], errors: [], absent: [] },
  } as unknown as Catalog;
  const held = () =>
    slots.held(catalog, {
      ...{ id: uuid(1), owner: uuid(1), sourceId: "/app", launcher: ref },
      computer: undefined,
    });
  assert.equal(held(), undefined);
  stores.projects.preferAccount({ ...ref, sourceId: "/app", account: "one" });
  assert.equal(held()!.account!.account, "one");
  stores.projects.preferAccount({ ...ref, sourceId: "/app", account: "two" });
  assert.equal(held(), undefined);
  stores.close();
});

test("A tool that does not say its numbers yet does not delay the starts", async (t) => {
  const { w, request } = await planned(t);
  await look(w);
  const orca = w.services.orchestrators.find((o) => o.id === "orca")!;
  const { promise, resolve } = Promise.withResolvers<[]>();
  orca.quotas = () => promise;
  w.end("before");
  await Promise.race([look(w), wait(10_000, undefined, { ref: false })]);
  assert.ok(isStarted(w, request));
  // After a long time without numbers, a start waits for them.
  const next = await plan(w, "next");
  w.end("next");
  w.pass(10);
  const seen = w.observe();
  await wait(50);
  assert.ok(!isStarted(w, next));
  resolve([]);
  await seen;
  assert.ok(isStarted(w, next));
});

test("The log and the page say that a tool failed, and nothing of its answer", async (t) => {
  const lines: string[] = [];
  const stores = openStores();
  const tool = {
    id: "orca",
    quotas: () => Promise.reject(Error("me@example.com is over")),
  } as Partial<Orchestrator> as Orchestrator;
  const failures = createFailureLog((line) => lines.push(line));
  let used = true;
  const reader = createQuotas(
    { failures, orchestrators: [tool] },
    ...([stores.quotas, () => used] as const),
  );
  await reader.refresh();
  assert.equal(lines.length, 1);
  assert.match(lines[0], /Orca · another failure/);
  assert.match(reader.show().errors!.orca!, /Orca/);
  assert.doesNotMatch(lines[0] + reader.show().errors!.orca, /@/);
  // Only the last read counts.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 5 * 60_000 });
  const { quotas } = tool;
  tool.quotas = async () => [];
  await reader.refresh();
  assert.deepEqual(reader.show().errors, {});
  // Nor does a tool that no project uses any more keep its failure.
  tool.quotas = quotas;
  t.mock.timers.tick(5 * 60_000);
  await reader.refresh();
  assert.ok(reader.show().errors!.orca);
  used = false;
  t.mock.timers.tick(5 * 60_000);
  await reader.refresh();
  assert.deepEqual(reader.show().errors, {});
  stores.close();
});

test("The limit of one model holds back only the starts that can use it", async (t) => {
  const w = await world(t, automatic);
  w.state.models = ["claude-fable-5-2", "claude-opus-5-5"].map((id) => ({
    ...{ id, model: id, thinkingOptionIds: [] },
  }));
  const resetsAt = new Date(Date.now() + 60 * minute).toISOString();
  w.state.quotas.paseo = [
    {
      ...{ provider: "codex", account: "codex", at: new Date().toISOString() },
      windows: [{ kind: "week", used: 10, resetsAt }],
      groups: [
        { name: "Fable", windows: [{ kind: "week", used: 100, resetsAt }] },
      ],
    },
  ];
  await w.limit({ type: "mac", running: 1 });
  const planOf = (model?: string) =>
    w.plan("before", {
      ...w.approved({ bot: undefined, model, taskId: w.addTask() }),
      workflow: undefined,
    });
  const waiting = [await planOf("claude-fable-5-2"), await planOf()];
  const opus = await planOf("claude-opus-5-5");
  w.end("before");
  await look(w);
  await look(w);
  for (const request of waiting) {
    const { note: reason, queue } = await waitOf(w, request);
    assert.equal(
      reason,
      "The Codex account in Paseo used 100% of its limit for the week (Fable).",
    );
    assert.equal(queue!.account!.model, request.model);
  }
  assert.ok(isStarted(w, opus));
});

test("The numbers of an older release are copied once, and its table stays as it is", () => {
  const path = join(folder("account-use"), "ducky.sqlite");
  const old = new DatabaseSync(path);
  const at = new Date().toISOString();
  const of = (account: string): Quota => ({
    ...{ orchestrator: "orca", provider: "codex", account, at },
    windows: [{ kind: "week", used: 5 }],
  });
  old.exec(
    "CREATE TABLE quotas (account TEXT PRIMARY KEY, at TEXT NOT NULL, record TEXT NOT NULL) STRICT",
  );
  const add = old.prepare("INSERT INTO quotas VALUES (?,?,?)");
  add.run("orca/codex/one", at, JSON.stringify(of("one")));
  const known = () => {
    const store = openQuotas(path);
    const { accounts } = store.get();
    return { accounts: accounts.map((a) => a.account), store };
  };
  const first = known();
  assert.deepEqual(first.accounts, ["one"]);
  first.store.remember([{ ...of("two"), provider: "sample" }]);
  first.store.close();
  add.run("orca/codex/three", at, JSON.stringify(of("three")));
  const second = known();
  assert.deepEqual(second.accounts, ["one", "two"]);
  second.store.close();
  assert.deepEqual(
    old
      .prepare("SELECT account FROM quotas ORDER BY account")
      .all()
      .map((row) => row.account),
    ["orca/codex/one", "orca/codex/three"],
  );
  old.close();
});
