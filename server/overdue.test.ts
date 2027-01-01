import "../testing/setup.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type Assignment } from "../shared/schema/launch.ts";
import { computersWith, pretend } from "./computers/pretend.fixture.ts";
import { awayTimes } from "./overdue.ts";
import { world } from "./workflows.fixture.ts";

test("Each check notes when an agent waits for the owner, goes on and rests", async (t) => {
  const w = await world(t);
  const request = await w.launch();
  const agent = w.agent(request.requestId);
  const noted = () => {
    const db = new DatabaseSync(w.dbPath);
    const { record } = db
      .prepare("SELECT record FROM assignments WHERE requestId=?")
      .get(request.requestId) as { record: string };
    db.close();
    const { answeredAt, rests, waitsForYou } = JSON.parse(record) as Assignment;
    return { answeredAt, rests, waitsForYou };
  };
  const nothing = {
    answeredAt: undefined,
    rests: undefined,
    waitsForYou: undefined,
  };
  await w.observe();
  assert.deepEqual(noted(), nothing);
  w.set(agent, { status: "waiting" });
  await w.observe();
  assert.deepEqual(noted(), { ...nothing, waitsForYou: true });
  w.pass(60);
  w.set(agent, { status: "running" });
  await w.observe();
  const { answeredAt, ...more } = noted();
  assert.deepEqual(more, { rests: undefined, waitsForYou: undefined });
  // The hour before the answer was the time of the owner.
  assert.ok(answeredAt && Date.now() - Date.parse(answeredAt) < 60_000);
  w.end(agent);
  await w.observe();
  assert.deepEqual(noted(), {
    answeredAt,
    rests: true,
    waitsForYou: undefined,
  });
});

test("A computer that is away or off holds its work, and one that was removed does not", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 2) });
  const there = pretend();
  const computers = computersWith(there);
  t.after(() => computers.close());
  const { id } = there.saved;
  // One agent works there, and the other one on this Mac.
  const projects = {
    assignment: (work: string) => ({
      computer: work === "far" ? id : undefined,
    }),
  } as unknown as Parameters<typeof awayTimes>[1]["projects"];
  const times = awayTimes({ computers }, { projects });
  const at = () => [times.isAwayFor("far"), times.backAt(id)];
  there.become("ready");
  const since = Date.now();
  t.mock.timers.tick(60_000);
  assert.deepEqual(at(), [false, since]);
  there.become("away");
  t.mock.timers.tick(60_000);
  assert.deepEqual(at(), [true, Date.now()]);
  there.become("ready");
  computers.change((all) => all.map((c) => ({ ...c, on: false })));
  t.mock.timers.tick(60_000);
  assert.deepEqual(at(), [true, Date.now()]);
  computers.change(() => []);
  assert.deepEqual(at(), [false, 0]);
  assert.deepEqual(
    [times.isAwayFor("here"), times.backAt(undefined)],
    [false, 0],
  );
});
