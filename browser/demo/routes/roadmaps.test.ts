import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { answer } from "../server.ts";
import { change } from "../state.ts";
import { advance } from "./roadmaps.ts";

const send = async (value: unknown, path = "/api/page/change-roadmap") =>
  (await answer(path, { method: "POST", body: JSON.stringify(value) })).status;
const overview = async (): Promise<Snapshot> =>
  (await answer("/api/page/overview")).json();
const planOf = async (projectId: string) =>
  (await overview()).roadmaps!.find((r) => r.projectId === projectId)!;
const states = async (projectId: string) =>
  (await planOf(projectId)).steps.map((s) => s.state.kind);

test("a plan starts once, from the version that the page showed", async () => {
  const { id, version, steps } = await planOf("browser");
  const [first, second] = steps.map(({ key, botId, direction, after }) => ({
    ...{ key, botId, direction, after },
  }));
  const edit = {
    ...{ type: "edit", id, version, message: false },
    steps: [{ ...first, direction: "Keep it small." }, second],
  };
  assert.equal(await send(edit), 200);
  // Another page still has the version before it.
  assert.equal(await send({ type: "approve", id, version }), 409);
  const next = await planOf("browser");
  const prompts = await (
    await answer(`/api/page/roadmap-prompts?id=${id}`)
  ).json();
  assert.equal(prompts.version, next.version);
  assert.match(prompts.steps[0].prompts[0].prompt, /Keep it small\./);
  const approve = { type: "approve", id, version: next.version };
  const before = (await overview()).agents.length;
  assert.equal(await send(approve), 200);
  assert.equal(await send(approve), 409);
  assert.equal((await overview()).agents.length, before + 1);
  assert.deepEqual(await states("browser"), ["working", "waiting"]);
});

test("a step waits for the merge, and a pause holds it", async () => {
  const { id } = await planOf("browser");
  advance(id);
  assert.deepEqual(await states("browser"), ["ready", "waiting"]);
  await send({ type: "pause", paused: true }, "/api/page/change-plan");
  advance(id);
  assert.deepEqual(await states("browser"), ["done", "waiting"]);
  await send({ type: "pause", paused: false }, "/api/page/change-plan");
  assert.deepEqual(await states("browser"), ["done", "working"]);
});

test("only a step that needs the owner can be left out", async () => {
  const { id, steps } = await planOf("recipes");
  const leave = (at: number) =>
    send({ type: "leave", id, launchId: steps[at].launchId });
  assert.equal(await leave(0), 409);
  assert.equal(await leave(2), 200);
  assert.equal(await leave(2), 409);
  assert.deepEqual(await states("recipes"), [
    "ready",
    "held",
    "left",
    "working",
  ]);
});

test("a new version keeps the steps that are over", async () => {
  const running = await planOf("plants");
  const next = {
    ...running,
    ...{ id: crypto.randomUUID(), version: "next" },
    state: { kind: "proposed" as const, revises: running.id },
    steps: [
      {
        ...running.steps.at(-1)!,
        ...{ key: "fresh", launchId: crypto.randomUUID() },
        after: [{ step: "weather", until: "merged" as const }],
      },
    ],
  };
  change((data) => ({ ...data, roadmaps: [...data.roadmaps!, next] }));
  const { id, version } = next;
  assert.equal(await send({ type: "approve", id, version }), 200);
  const { steps } = await planOf("plants");
  assert.deepEqual(
    steps.map((s) => s.key),
    [
      ...["water", "find", "backup", "calendar", "units", "photo", "weather"],
      // The last one did not start, so the new version leaves it out.
      ...["note", "timeline", "space", "garden"],
      ...["harvest", "soil", "shed", "fresh"],
    ],
  );
});

test("a step that started early opens its pull request after the merge", async () => {
  const { id } = await planOf("plants");
  const stateOf = async (key: string) =>
    (await planOf("plants")).steps.find((s) => s.key === key)!.state.kind;
  while ((await stateOf("photo")) !== "done") {
    assert.equal(await stateOf("timeline"), "review");
    advance(id);
  }
  advance(id);
  const { pull, state } = (await planOf("plants")).steps.find(
    (s) => s.key === "timeline",
  )!;
  assert.equal(state.kind, "ready");
  assert.ok((await overview()).prs.some((p) => p.url === pull?.url));
});

test("the work of a plan goes on until every step is over", async () => {
  const { id } = await planOf("plants");
  for (let i = 0; i < 60 && (await planOf("plants")).state.kind !== "done"; i++)
    advance(id);
  assert.equal((await planOf("plants")).state.kind, "done");
});

const named = async (name: string) =>
  (await overview()).roadmaps!.find((r) => r.name === name)!;

test("a rename keeps the version, and takes no name of another plan", async () => {
  const { id, version } = await named("Accounts");
  assert.equal(await send({ type: "rename", id, name: "search" }), 409);
  assert.equal(await send({ type: "rename", id, name: "People" }), 200);
  assert.equal((await named("People")).version, version);
  assert.equal(await send({ type: "approve", id, version }), 200);
  assert.equal((await named("People")).state.kind, "running");
});

test("a step waits for another plan, and goes on without it only when the owner says so", async () => {
  const { id } = await named("Search");
  const filters = async () =>
    (await named("Search")).steps.find((s) => s.key === "filters")!;
  assert.equal((await filters()).state.kind, "waiting");
  assert.equal(
    await send({ type: "stop", id: (await named("Speed")).id }),
    200,
  );
  const { launchId, state } = await filters();
  assert.ok(state.kind === "stopped" && state.lost, JSON.stringify(state));
  assert.match(state.reason, /The plan “Speed” was stopped/);
  assert.equal(await send({ type: "retry", id, launchId }), 409);
  assert.equal(await send({ type: "without", id, launchId }), 200);
  const { afterPlans, state: next } = await filters();
  assert.deepEqual([next.kind, afterPlans], ["working", undefined]);
});
