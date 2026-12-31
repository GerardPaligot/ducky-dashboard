import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { skillIn } from "../shared/harness.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { waitingForTool } from "../shared/waiting.ts";
import {
  approval,
  approving,
  plan as drawing,
  studio,
} from "./designs.fixture.ts";
import { withWorkbench } from "./harness.fixture.ts";
import { type FoundSkill } from "./orchestrators/tools.ts";
import { automatic, world, type World } from "./workflows.fixture.ts";

// What happens to the work while the plugin of its first message is not there. Nothing starts
// with other instructions, and nothing asks for more than one click.

const day = 24 * 60;

const off =
  "The plugin workbench of Codex is turned off for this account. Turn it on, or change the harness.";
const gone =
  "Codex does not have the plugin workbench for this account. Install it, or change the harness.";

// Another harness changes nothing for what starts as it was approved.
const kept =
  "Codex does not have the plugin workbench for this account. Install it.";

const ducky = { kind: "ducky" } as const;

async function start(t: TestContext) {
  const w = await world(t, automatic);
  return { w, ...(await withWorkbench(w)) };
}

async function look(w: Pick<World, "observe" | "pass">, minutes = 1) {
  w.pass(minutes);
  await w.observe();
}

// A start that waits for this agent.
const plan = (w: World, after: string, more: Partial<ApprovedLaunch> = {}) =>
  w.plan(after, {
    ...w.approved({ bot: undefined, taskId: w.addTask(), ...more }),
    workflow: undefined,
  });

// Each start, with the skill that opens it.
const startsOf = (w: World) =>
  w.state.started.map((s) => [s.requestId, skillIn(s.prompt)]);

const isStarted = (w: World, { requestId }: { requestId: string }) =>
  w.state.started.some((s) => s.requestId === requestId);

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

const cards = async (w: Pick<World, "read">) =>
  waitingForTool(await w.read()).map(({ tool }) => tool.plugin);

const told = async (w: World) =>
  (await w.read()).activity!.filter((a) => a.kind === "tool-missing");

for (const [found, note, why] of [
  ["missing", gone, "missing"],
  ["off", off, "off"],
  [
    "noSkill",
    "The plugin workbench of Codex does not have the skill build. Update it, or change the harness.",
    "noSkill",
  ],
  [
    "unknown",
    "Ducky cannot read the plugins of Codex for this account, so it starts nothing with it. Change the harness, or update Ducky.",
    "unchecked",
  ],
] as [FoundSkill, string, string][])
  test(`A plugin that is "${found}" starts nothing, and what is planned goes on without a click once it is there`, async (t) => {
    const { plugin, w } = await start(t);
    const request = await plan(w, "before");
    plugin.found = found;
    // A click gets the reason at once.
    const refused = await w.post("launch", w.approved({ bot: undefined }));
    assert.deepEqual([refused.status, refused.body.error], [409, note]);
    w.end("before");
    for (const minutes of [1, 1, day, 20 * day]) await look(w, minutes);
    const state = await waitOf(w, request);
    assert.equal(state.note, note);
    assert.deepEqual(state.queue!.tool, {
      ...{ orchestrator: "paseo", provider: "codex" },
      plugin: {
        ...{ name: "workbench", skill: "build", why, account: "codex" },
      },
    });
    await w.restart();
    await look(w);
    await waitOf(w, request);
    assert.deepEqual(w.state.started, []);
    plugin.found = "there";
    await look(w, 6);
    await look(w);
    assert.deepEqual(startsOf(w), [[request.requestId, "workbench:build"]]);
  });

// What the card of the plugin sends.
const asked = {
  ...{ orchestrator: "paseo", provider: "codex" },
  plugin: { name: "workbench", account: "codex" },
};

test("Check again starts what waits at once", async (t) => {
  const { plugin, w } = await start(t);
  const request = await plan(w, "before");
  // Nobody can say that a plugin is back when no start looked for it.
  assert.equal((await w.post("tools", asked)).status, 502);
  plugin.found = "off";
  w.end("before");
  await look(w);
  await look(w);
  const again = () => w.post("tools", asked);
  // What the card then shows.
  const problem = async () =>
    (await again()).body.tools.find(({ id }: { id: string }) => id === "codex")
      .problem;
  assert.equal(await problem(), off);
  plugin.answer = () => Promise.reject(Error("private"));
  assert.equal((await again()).status, 502);
  plugin.answer = undefined;
  plugin.found = "there";
  assert.equal(await problem(), undefined);
  await w.observe();
  assert.ok(isStarted(w, request));
});

test("Two tasks that miss one plugin have one card, and two accounts have two", async (t) => {
  const { plugin, w } = await start(t);
  w.state.otherAccounts = ["work"];
  const requests = [
    await plan(w, "before"),
    await plan(w, "before"),
    await plan(w, "before", { account: "work" }),
  ];
  plugin.found = "missing";
  w.end("before");
  await look(w);
  await look(w);
  for (const request of requests) await waitOf(w, request);
  const items = new Set((await told(w)).map(({ item }) => item));
  assert.deepEqual(
    [...items].map((item) => item.split("/plugin/")[1]).toSorted(),
    ["workbench/codex", "workbench/work"],
  );
  assert.deepEqual(
    (await told(w)).map(({ title }) => title),
    ["Plugin workbench", "Plugin workbench"],
  );
  assert.equal((await cards(w)).length, 3);
  // Only one account gets it.
  plugin.byAccount.work = "there";
  await look(w, 6);
  await look(w);
  assert.deepEqual(
    requests.map((request) => isStarted(w, request)),
    [false, false, true],
  );
});

test("Files that take too long start nothing, and show no card", async (t) => {
  const { plugin, w } = await start(t);
  const request = await plan(w, "before");
  plugin.answer = () => Promise.reject(Error("The answer took too long"));
  w.end("before");
  await look(w);
  await look(w);
  const { note, queue } = await waitOf(w, request);
  assert.equal(queue?.tool, undefined);
  assert.match(note!, /could not check the skills of Codex/);
  assert.deepEqual([await cards(w), await told(w)], [[], []]);
  assert.deepEqual(w.state.started, []);
  const click = await w.post("launch", w.approved({ bot: undefined }));
  assert.equal(click.status, 502);
  plugin.answer = undefined;
  await look(w, 6);
  await look(w);
  assert.ok(isStarted(w, request));
});

test("A plugin that goes away during a workflow holds only the step that needs it", async (t) => {
  const { plugin, w } = await start(t);
  const request = await w.launch();
  plugin.found = "missing";
  // The message to the agent that wrote the code needs no plugin.
  w.write(request);
  await look(w);
  assert.equal(w.state.sent.length, 1);
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await look(w);
  await look(w);
  assert.ok(isStarted(w, request.workflow!.review![0]));
  assert.deepEqual(await cards(w), []);
});

test("A change of the harness stops a planned start, and asks", async (t) => {
  const { plugin, save, w } = await start(t);
  const request = await plan(w, "before");
  plugin.found = "missing";
  w.end("before");
  await look(w);
  await look(w);
  await waitOf(w, request);
  // It does not wait for the old plugin any more.
  await save(ducky);
  await look(w);
  await look(w);
  const state = await stateOf(w, request);
  assert.equal(state.kind, "stopped", JSON.stringify(state));
  assert.deepEqual([w.state.started, await cards(w)], [[], []]);
});

test("The steps of a workflow go on as they were approved after a change of the harness", async (t) => {
  const { save, w } = await start(t);
  const request = await w.launch();
  await save(ducky);
  w.write(request);
  await look(w);
  w.end(w.agent(request.requestId));
  w.openPull(request);
  await look(w);
  await look(w);
  assert.equal((await waitOf(w, request)).kind, "waiting");
  const [step] = request.workflow!.review!;
  assert.ok(isStarted(w, step));
  assert.equal(skillIn(w.state.started[0].prompt), "workbench:build");
});

test("The builder of an approved design keeps the harness of its approval", async (t) => {
  const s = await studio(t);
  const { plugin, save } = await withWorkbench(s);
  await s.start();
  s.write(drawing());
  s.rest();
  await look(s);
  await look(s);
  await save(ducky);
  plugin.found = "missing";
  const refused = await s.approve();
  assert.deepEqual([refused.status, refused.body.error], [409, kept]);
  assert.deepEqual(s.builds(), []);
  plugin.found = "there";
  assert.equal((await s.approve()).status, 200);
  await look(s);
  await look(s);
  assert.equal(skillIn(s.builds()[0].prompt), "workbench:build");
});

test("A design that the Chief of Staff approved waits for the plugin of its builder", async (t) => {
  const s = await approving(t);
  const { plugin, save } = await withWorkbench(s);
  await s.reading();
  await save(ducky);
  plugin.found = "missing";
  await s.answer(approval);
  await look(s);
  await look(s);
  assert.deepEqual(s.builds(), []);
  assert.equal((await s.one()).note, kept);
  assert.deepEqual(
    (await cards(s)).map((plugin) => plugin?.name),
    ["workbench"],
  );
  plugin.found = "there";
  await look(s, 6);
  await look(s);
  assert.equal(skillIn(s.builds()[0].prompt), "workbench:build");
});

test("An agent that no harness opens waits for no plugin", async (t) => {
  const { plugin, w } = await start(t);
  plugin.found = "missing";
  const custom = { profile: "custom", instructions: "Look at it." } as const;
  const request = await plan(w, "before", custom);
  w.end("before");
  await look(w);
  assert.ok(isStarted(w, request));
});
