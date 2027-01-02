import "../../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  gardenCleanup,
  openWork,
  type GardenCleanup,
} from "../../../shared/schema/garden.ts";
import { ownCorrection } from "../../../shared/schema/choices.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { workOn } from "../../../shared/state/garden.ts";
import { cleanups as recorded, corrections } from "../data/garden.ts";
import { answer } from "../server.ts";

const projectId = "plants";

const send = async (path: string, value: unknown) => {
  const response = await answer(path, {
    method: "POST",
    body: JSON.stringify(value),
  });
  return { status: response.status, body: await response.json() };
};

const ask = (value: unknown) => send("/api/page/change-garden", value);

const read = async (): Promise<Snapshot> =>
  (await answer("/api/page/overview")).json();

const shown = async () => (await read()).garden!;

const launch = (requestId: string, { id }: GardenCleanup) =>
  send("/api/page/launch", {
    ...{ requestId, projectId, lessons: id, cleanup: true, profile: "auto" },
    ...{ orchestrator: "paseo", provider: "claude", account: "claude" },
    ...{ instructions: "", prompt: "Sample" },
  });

test("the demo has cleanups and corrections that Ducky would take", async () => {
  // The projects of the demo have a name as their ID.
  const found = recorded.map((c) =>
    gardenCleanup.parse({ ...c, projectId: crypto.randomUUID() }),
  );
  assert.deepEqual(
    found.map((c) => c.kind),
    ["duplicate", "enforced"],
  );
  const open = openWork.parse(
    await (await answer("/api/page/open-work?project=" + projectId)).json(),
  );
  assert.deepEqual(
    found.map((c) => workOn(c, open).length),
    [1, 0],
  );
  const own = corrections[projectId].map((c) => ownCorrection.parse(c));
  assert.deepEqual(own.map((c) => c.never).sort(), [false, true]);
  // The screen of a task shows one of them.
  const { workflows } = await read();
  assert.ok(own.some((c) => workflows!.runs.some((r) => r.id === c.runId)));
});

test("the demo refuses what the server refuses, and each cleanup has its pull request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const [first, second] = (await shown()).cleanups;
  const early = await ask({ type: "look", projectId });
  assert.equal(early.status, 409);
  assert.match(early.body.error, /^Decide/);
  const change = (id: string, what: string, rule?: string) =>
    ask({ type: "change", id, what, rule });
  const leak = await change(first.id, "Read ~/notes first.");
  assert.equal(leak.status, 400);
  assert.match(leak.body.error, /a path of this computer/);
  assert.equal((await change(second.id, "Mine.", "Mine.")).status, 400);
  assert.equal((await change(first.id, "Mine.", "My rule.")).status, 200);
  const refuse = (refused: boolean) =>
    ask({ type: "refuse", id: second.id, refused });
  assert.equal((await refuse(true)).status, 200);
  assert.equal((await refuse(true)).status, 409);
  assert.equal((await launch(crypto.randomUUID(), second)).status, 409);
  assert.equal((await refuse(false)).status, 200);

  // Its agent stopped, so the cleanup can come back.
  const one = crypto.randomUUID();
  assert.equal((await launch(one, first)).status, 200);
  assert.equal((await launch(crypto.randomUUID(), first)).status, 409);
  const reopen = () => ask({ type: "reopen", id: first.id });
  assert.equal((await reopen()).status, 409);
  await send("/api/page/act", { type: "stop", id: "demo-" + one });
  t.mock.timers.tick(5000);
  assert.equal((await reopen()).status, 200);
  const [again] = (await shown()).cleanups;
  assert.deepEqual([again.what, again.rule!.text], ["Mine.", "My rule."]);

  for (const cleanup of [first, second])
    assert.equal((await launch(crypto.randomUUID(), cleanup)).status, 200);
  const works = await ask({ type: "look", projectId });
  assert.match(works.body.error, /still does an accepted cleanup/);
  t.mock.timers.tick(5000);
  const { agents, prs } = await read();
  for (const { title } of [first, second])
    assert.equal(prs.filter((p) => p.title === title).length, 1);
  assert.ok(agents.some((a) => a.title.startsWith("Cleanups")));
  const twice = await reopen();
  assert.match(twice.body.error, /has this cleanup already/);

  // The next look finds nothing.
  assert.equal((await ask({ type: "look", projectId })).status, 200);
  assert.equal((await shown()).looks[0].state.kind, "working");
  t.mock.timers.tick(5000);
  const { cleanups, looks } = await shown();
  assert.deepEqual([cleanups.length, looks[0].state.kind], [0, "empty"]);
});
