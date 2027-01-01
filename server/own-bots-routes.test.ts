import "../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { ownPath } from "../shared/own-bots.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { jobOf, ownWorld, reader } from "./own-bots.fixture.ts";
import { scheduleOf } from "./own-skills.ts";
import { task } from "./roadmaps.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

test("The page of a bot has its last starts and refusals, with the reasons", async (t) => {
  const o = await ownWorld(t, { jobs: { [reader]: jobOf({ asks: true }) } });
  o.newTask();
  await o.look();
  await o.answer([reader]);
  o.newTask();
  o.w.pass(10);
  await o.look();
  await o.answer();
  const { body, status } = await o.w.get("own-bots?bot=" + reader);
  assert.equal(status, 200);
  assert.equal(body.starts.length, 1);
  assert.equal(body.starts[0].state.kind, "asks");
  assert.deepEqual(
    body.refusals.map((r: { why: string }) => r.why),
    ["It does not fit."],
  );
  assert.equal((await o.w.get("own-bots?bot=other")).status, 400);
  assert.deepEqual((await o.w.get("own-bots?bot=" + uuid(99))).body, {
    ...{ starts: [], refusals: [] },
  });
});

test("Ducky refuses what is not a request of the owner", async (t) => {
  const o = await ownWorld(t);
  const refused = async (body: object, expected: number) =>
    assert.equal(
      (await o.w.post("own-bots", body)).status,
      expected,
      JSON.stringify(body),
    );
  await refused({ type: "start", bot: reader }, 400);
  await refused({ type: "start", bot: reader, on: "project", why: "x" }, 400);
  await refused({ type: "start", bot: reader, on: "project" }, 409);
  await refused({ type: "start", bot: uuid(99), on: "project" }, 409);
  await refused({ type: "start", bot: uuid(1), on: "project" }, 409);
  await refused({ type: "pause", bot: uuid(1), paused: true }, 404);
  await refused({ type: "allow", id: uuid(99) }, 404);
  await refused({ type: "refuse", id: uuid(99) }, 404);
  assert.equal((await o.w.get("own-bots/try?id=" + uuid(99))).status, 404);
  assert.deepEqual(o.starts(), []);
});

test("A click starts at once, whatever the day limit says", async (t) => {
  const o = await ownWorld(t, {
    jobs: { [reader]: jobOf({ perDay: 1, asks: true }) },
  });
  for (const n of [1, 2]) {
    const on = "task:" + task(n);
    const { status } = await o.own({ type: "start", bot: reader, on });
    assert.equal(status, 200);
  }
  await o.look();
  assert.equal(o.launched().length, 2);
});

test("The key of a question opens only its address", async (t) => {
  const o = await ownWorld(t);
  const id = o.newTask();
  await o.look();
  const key = keyOf(o.choosers()[0].prompt);
  const start = { type: "start", bot: reader, on: "task:" + id };
  const { body, status } = await ask(o.w, start, key, "/api/own-bots");
  assert.equal(status, 403);
  assert.match(body.error, /only say once which bots start/);
  for (const path of ["/api/lead", "/api/end", "/api/check"])
    assert.notEqual((await ask(o.w, {}, key, path)).status, 200, path);
  assert.equal((await ask(o.w, {}, "other", ownPath)).status, 401);
  assert.deepEqual(o.starts(), []);
});

test("The form gets the skills of the project, with what each one says about its time", async (t) => {
  const o = await ownWorld(t);
  const write = (folder: string, name: string, text: string) => {
    const path = join(o.w.root, folder, "skills", name);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "SKILL.md"), text);
  };
  write(".claude", "repair-docs", "---\nschedule: After a merge.\n---\nDo it.");
  write(".agents", "repair-docs", "---\nschedule: Never.\n---\n");
  write(".agents", "triage", "Do it.\n---\nschedule: Now.\n---\n");
  mkdirSync(join(o.w.root, ".agents/skills/empty"));
  const { body } = await o.w.get("own-bots/skills?project=" + o.w.project.id);
  assert.deepEqual(body, [
    { name: "repair-docs", schedule: "After a merge." },
    { name: "triage" },
  ]);
  assert.equal(
    (await o.w.get("own-bots/skills?project=" + uuid(99))).status,
    404,
  );
});

test("Only the first block of a skill says when it runs, on one line", () => {
  const block = (line: string) => `---\nname: x\n${line}\n---\nText.`;
  assert.equal(
    scheduleOf(block('schedule: "A task  is new."')),
    "A task  is new.",
  );
  assert.equal(scheduleOf(block("schedule:")), undefined);
  assert.equal(scheduleOf(block("name: y")), undefined);
  assert.equal(scheduleOf("---\nschedule: No end."), undefined);
  assert.equal(scheduleOf(block("schedule: a\u2028b")), "a b");
  assert.equal(scheduleOf(block("schedule: " + "x".repeat(400)))!.length, 300);
});
