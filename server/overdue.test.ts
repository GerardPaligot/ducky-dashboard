import "../testing/setup.ts";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type Assignment } from "../shared/schema/launch.ts";
import { computersWith, pretend } from "./computers/pretend.fixture.ts";
import { awayTimes, createOwnerTime } from "./overdue.ts";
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

const minutes = 60_000;
const begin = Date.parse("2026-03-10T09:00:00.000Z");
const afterMinutes = (n: number) => begin + n * minutes;
const untilOf = (n: number) => new Date(afterMinutes(n)).toISOString();

// Looks each minute from one moment to another, and gives the last answer.
function looks(
  clock: ReturnType<typeof createOwnerTime>,
  from: number,
  to: number,
  first?: { until: string },
) {
  let known = first;
  let over = false;
  for (let n = from; n <= to; n++) {
    assert.equal(over, false, `It was over before minute ${n}.`);
    const found = clock.look("one", known, afterMinutes(n));
    known = found.later;
    over = found.over;
  }
  return { until: known!.until, over };
}

test("The owner has 4 hours to answer, and no minute more", () => {
  const clock = createOwnerTime();
  assert.deepEqual(looks(clock, 0, 239), { until: untilOf(240), over: false });
  assert.deepEqual(looks(clock, 240, 240, { until: untilOf(240) }), {
    ...{ until: untilOf(240), over: true },
  });
});

test("After a time without a look, the owner has 15 minutes to see it again", () => {
  const clock = createOwnerTime();
  const { until } = looks(clock, 0, 200);
  // Ten minutes are a slow check, and no gap.
  assert.equal(looks(clock, 210, 210, { until }).until, untilOf(240));
  const slept = looks(clock, 300, 300, { until });
  assert.deepEqual(slept, { until: untilOf(315), over: false });
  assert.equal(looks(clock, 301, 315, slept).over, true);
});

test("A restart is such a time too, also a short one", () => {
  const { until } = looks(createOwnerTime(), 0, 239);
  const again = looks(createOwnerTime(), 240, 240, { until });
  assert.deepEqual(again, { until: untilOf(255), over: false });
});

test("A gap never makes a time that is still far shorter or longer", () => {
  const clock = createOwnerTime();
  const { until } = looks(clock, 0, 10);
  assert.equal(looks(clock, 100, 100, { until }).until, until);
});

test("Each item has a clock of its own", () => {
  const clock = createOwnerTime();
  const { until } = looks(clock, 0, 239);
  // Nobody looked at the other one yet.
  const { over } = clock.look("two", { until }, afterMinutes(240));
  assert.equal(over, false);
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
