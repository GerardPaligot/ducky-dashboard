import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { pausedNote } from "../plans.ts";
import { type OwnStart } from "../schema/own-bots.ts";
import { type Snapshot } from "../schema/snapshot.ts";
import { waitingForAccount } from "../waiting.ts";
import {
  answersOf,
  isAnswered,
  isTried,
  ownQueue,
  startStatus,
  subjectText,
  withOwnBots,
  type WaitingStart,
} from "./own-bots.ts";

const at = "2026-01-02T10:00:00.000Z";
const id = crypto.randomUUID();
const botId = crypto.randomUUID();
const projectId = crypto.randomUUID();

const startWith = (state: OwnStart["state"]): WaitingStart => ({
  ...{ id, projectId, botId, on: "task:example/app#4", why: "It is new." },
  ...{ createdAt: at, state },
});

const world = (...waiting: WaitingStart[]): Snapshot => ({
  ...{ agents: [], errors: {}, prs: [] },
  tasks: [{ id: "example/app#4", title: "Water the plants", url: "" }],
  bots: [{ id: botId, name: "Sorter" }] as Snapshot["bots"],
  ownBots: { asks: true, paused: [], waiting, failed: [] },
});

const held = startWith({ kind: "held", because: "limit", note: "Tomorrow." });
const asking = startWith({ kind: "asks" });
const unsure = startWith({
  kind: "planned",
  plan: { kind: "unconfirmed", reason: "The tool did not answer." },
});
const planned = startWith({ kind: "planned", plan: { kind: "waiting" } });

test("only a start that asks, or that nobody confirmed, needs the owner", () => {
  assert.deepEqual(ownQueue(world(held)), []);
  assert.deepEqual(ownQueue(world(planned)), []);
  const [item] = ownQueue(world(asking));
  assert.equal(item.reason, "Start · Asks you");
  assert.equal(item.entry.value.title, "Sorter · Water the plants");
  assert.deepEqual(answersOf(asking), { allow: true, refuse: "Don’t start" });
  const [other] = ownQueue(world(unsure));
  assert.deepEqual(
    [other.reason, other.tone],
    ["Start · Unconfirmed", "failed"],
  );
  // It can work already, so the owner only closes it.
  assert.deepEqual(answersOf(unsure), { allow: false, refuse: "Close" });
  assert.equal(answersOf(startWith({ kind: "working" })), undefined);
  assert.equal(answersOf(startWith({ kind: "over", at })), undefined);
});

test("a start says why it waits and how it ended", () => {
  const detail = (start: WaitingStart, paused = false) =>
    startStatus(start, paused).detail;
  assert.equal(detail(held, true), "Tomorrow.");
  assert.equal(detail(planned), undefined);
  assert.equal(detail(planned, true), pausedNote);
  const ended = (reason?: string) =>
    startStatus(startWith({ kind: "over", at, reason }), false).label;
  assert.deepEqual(
    [ended(), ended("Its skill is gone.")],
    ["Finished", "Ended"],
  );
});

test("a subject has its title, or the name of what is not in the lists", () => {
  const data = world();
  assert.equal(subjectText("task:example/app#4", data), "Water the plants");
  assert.match(subjectText("task:example/app#5", data), /5/);
  assert.equal(subjectText("pull:7", data), "#7");
  assert.equal(subjectText("project", data), "The project");
});

test("a click shows at once, and only the state of Ducky proves an answer", () => {
  const data = world(asking);
  const paused = withOwnBots(data, { type: "pause", bot: botId, paused: true });
  assert.deepEqual(paused.ownBots!.paused, [botId]);
  const again = withOwnBots(paused, {
    type: "pause",
    bot: botId,
    paused: false,
  });
  assert.deepEqual(again.ownBots!.paused, []);
  assert.deepEqual(
    withOwnBots(data, { type: "refuse", id }).ownBots!.waiting,
    [],
  );
  const allow = { type: "allow", id } as const;
  assert.equal(isAnswered(data, allow), false);
  assert.equal(isAnswered(world(held), allow), true);
  assert.equal(isAnswered(world(held), { type: "refuse", id }), false);
  assert.equal(isAnswered(world(), { type: "refuse", id }), true);
  assert.equal(
    isAnswered(world(), { type: "start", bot: botId, on: "project" }),
    false,
  );
  assert.equal(isTried(), false);
});

test("a start that waits for its account is in the list of what waits", () => {
  const account = { orchestrator: "paseo", provider: "codex", account: "one" };
  const waits = startWith({
    kind: "planned",
    plan: { kind: "waiting", queue: { since: at, account } },
  } as OwnStart["state"]);
  assert.deepEqual(
    waitingForAccount(world(waits, held)).map((w) => w.title),
    ["Sorter"],
  );
});
