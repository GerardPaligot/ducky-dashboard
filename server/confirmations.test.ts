import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Outcome } from "../shared/schema/confirmations.ts";
import { answer, checking, question } from "./final.fixture.ts";
import { local } from "./local.fixture.ts";
import { world, type World } from "./workflows.fixture.ts";

const commands = (
  w: Pick<World, "post" | "project">,
  action: string,
  input: object,
) => {
  const ask = { action, projectId: w.project.id, input };
  const send = async (path: string, code?: string) =>
    (await w.post("confirmations/" + path, { ...ask, code })).body as Outcome;
  return {
    async code() {
      const shown = await send("propose");
      assert.ok(shown.state === "shown", JSON.stringify(shown));
      return shown.code;
    },
    confirm: (code: string) => send("confirm", code),
  };
};

const starting = async (w: World) => {
  w.state.listed = true;
  const ask = commands(w, "start", { task: "1", bot: w.bots[0].name });
  return { ...ask, code: await ask.code() };
};

// Ducky stopped after it took the code, before it saved how the action ended.
const cut = (w: World) =>
  w.sql(
    "UPDATE confirmations SET state='taken', record=json_remove(json_set(record,'$.state','taken'),'$.outcome','$.endedAt')",
  );

test("A code works after a restart, and gives the same result after another one", async (t) => {
  const w = await world(t);
  const { code, confirm } = await starting(w);
  await w.restart();
  const first = await confirm(code);
  assert.equal(first.state, "done", JSON.stringify(first));
  await w.restart();
  assert.deepEqual(await confirm(code), first);
  // Ducky also finds the result when it did not save it.
  await w.restart(() => cut(w));
  const found = await confirm(code);
  assert.equal(found.state, "done");
  assert.equal(w.state.started.length, 1);
});

test("A restart before the launch says that nothing was done", async (t) => {
  const w = await world(t);
  const { code, confirm } = await starting(w);
  await w.restart(() => cut(w));
  const outcome = await confirm(code);
  assert.ok(outcome.state === "refused");
  assert.match(outcome.says, /^Nothing was done\./);
  assert.equal(w.state.started.length, 0);
});

test("A lost answer starts one agent, and nobody knows until Ducky sees it", async (t) => {
  const w = await world(t);
  const { code, confirm } = await starting(w);
  w.state.answer = () => Promise.reject(Error("The line is cut"));
  const lost = await confirm(code);
  assert.equal(lost.state, "unknown", JSON.stringify(lost));
  assert.equal((await confirm(code)).state, "unknown");
  w.state.answer = undefined;
  await w.observe();
  await confirm(code);
  assert.equal(w.state.started.length, 1);
});

test("A lost answer sends one message", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  const { code, confirm } = commands(w, "message", { task: "1", text: "Yes." });
  const one = await code();
  assert.equal((await confirm(one)).state, "done");
  await w.restart(() => cut(w));
  assert.equal((await confirm(one)).state, "done");
  await w.observe();
  await w.observe();
  assert.equal(w.state.sent.length, 1);
});

test("A request to open a pull request that was not confirmed is not known", async (t) => {
  const l = await local(t, { settings: { openPR: false, review: undefined } });
  await l.writes();
  await l.observe();
  const { code, confirm } = commands(l, "message", { task: "1" });
  const one = await code();
  let asked = 0;
  l.state.queue = () => {
    asked++;
    return Promise.reject(Error("The line is cut"));
  };
  assert.equal((await confirm(one)).state, "unknown");
  assert.equal((await confirm(one)).state, "unknown");
  assert.equal(asked, 1);
});
