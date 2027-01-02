import "../../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { bot } from "../../../shared/schema/bots.ts";
import {
  ownHistory,
  ownTrial,
  projectSkills,
  shownOwnBots,
} from "../../../shared/schema/own-bots.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { sorter } from "../data/own-bots.ts";
import { answer } from "../server.ts";

const projectId = "letters";

const uuid = crypto.randomUUID();

const get = async (path: string) => (await answer(path)).json();

const ask = async (value: unknown) => {
  const response = await answer("/api/page/change-own-bot", {
    method: "POST",
    body: JSON.stringify(value),
  });
  return { status: response.status, body: await response.json() };
};

const read = (): Promise<Snapshot> => get("/api/page/overview");

// The projects of the demo have a name as their ID.
const real = <T extends { projectId: string }>(list: T[]) =>
  list.map((item) => ({ ...item, projectId: uuid }));

const history = async () => {
  const { refusals, starts } = await get("/api/page/own-bot?bot=" + sorter.id);
  return ownHistory.parse({ refusals, starts: real(starts) });
};

test("the demo answers with the shapes of the server", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  bot.parse(sorter);
  const { ownBots } = await read();
  const shown = shownOwnBots.parse({
    ...ownBots,
    waiting: real(ownBots!.waiting),
  });
  assert.deepEqual(
    shown.waiting.map((s) => s.state.kind),
    ["asks"],
  );
  const { refusals, starts } = await history();
  assert.deepEqual([starts.length, refusals.length], [3, 2]);
  const skills = await get("/api/page/skills?project=" + projectId);
  assert.ok(projectSkills.parse(skills).some((s) => s.schedule));
  assert.deepEqual(await get("/api/page/skills?project=plants"), []);

  const sentence = {
    ...{ type: "try", projectId, name: "Mine" },
    writes: false,
  };
  const about = (on: string) =>
    ask({ ...sentence, when: "When a task is new.", on });
  const { body } = await about("task");
  const trial = async () =>
    ownTrial.parse(await get("/api/page/trial?id=" + body.id));
  assert.equal((await trial()).state.kind, "working");
  t.mock.timers.tick(2000);
  assert.equal((await trial()).answer?.starts.length, 1);
  // It started nothing.
  assert.equal((await history()).starts.length, 3);
});

test("the owner answers, starts and pauses a bot in the demo", async () => {
  const [waiting] = (await read()).ownBots!.waiting;
  const allow = { type: "allow", id: waiting.id };
  assert.equal((await ask(allow)).status, 200);
  const { agents, ownBots, tasks } = await read();
  assert.deepEqual(ownBots!.waiting, []);
  const agent = agents.find((a) => a.launchId === waiting.id)!;
  // It works on work of its own, and the task that it is about stays open.
  assert.notEqual("task:" + agent.taskId, waiting.on);
  assert.ok(tasks.some((task) => "task:" + task.id === waiting.on));
  assert.equal((await ask({ type: "refuse", id: waiting.id })).status, 409);

  const click = (on: string) => ask({ type: "start", bot: sorter.id, on });
  assert.equal((await click("project")).status, 409);
  assert.equal((await click(waiting.on)).status, 409);
  const [, second] = (await history()).starts;
  assert.equal((await click(second.on)).status, 200);
  const pause = (paused: boolean) =>
    ask({ type: "pause", bot: sorter.id, paused });
  await pause(true);
  assert.deepEqual((await read()).ownBots!.paused, [sorter.id]);
  await pause(false);
  assert.deepEqual((await read()).ownBots!.paused, []);
});
