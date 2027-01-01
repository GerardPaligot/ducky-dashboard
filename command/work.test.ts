import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { answer, checking, question } from "../server/final.fixture.ts";
import { studio } from "../server/designs.fixture.ts";
import { inFix, local } from "../server/local.fixture.ts";
import { splitWorld } from "../server/splits.fixture.ts";
import { automatic, review, world } from "../server/workflows.fixture.ts";
import { terminal } from "./flow.fixture.ts";

// Reads the code from the JSON, as a script does, and confirms with it.
async function twice(
  act: ReturnType<typeof terminal>["act"],
  ...args: string[]
) {
  const asked = await act(...args, "--json");
  assert.equal(asked.code, 0, asked.text);
  const { code, shown } = JSON.parse(asked.text);
  const confirm = () => act(...args, "--json", "--confirm", code);
  const { code: exit, text } = await confirm();
  assert.equal(exit, 0, text);
  // The same code only says again what it did.
  assert.deepEqual(await confirm(), { code: 0, text });
  return { shown, result: JSON.parse(text) };
}

const refuses = async (
  act: ReturnType<typeof terminal>["act"],
  args: string[],
  reason: RegExp,
) => {
  const { code, text } = await act(...args);
  assert.equal(code, 1, text);
  assert.match(text, reason);
};

test("start begins one agent, and only with the code", async (t) => {
  const w = await world(t);
  w.state.listed = true;
  const { act } = terminal(w);
  const args = ["start", "1", "--bot", w.bots[0].name];
  const { code, text } = await act(...args);
  assert.equal(code, 0, text);
  assert.match(
    text,
    /^Starts .*\n[^]*\nNothing was changed\. To do it: ducky /,
  );
  assert.equal(w.state.started.length, 0);
  const { result } = await twice(act, ...args);
  assert.equal(w.state.started.length, 1);
  assert.equal(result.ids.task, "example/app#1");
  assert.equal(result.ids.launch, w.state.started[0].requestId);
});

test("message and check use the answer of the last final check", async (t) => {
  const w = await checking(t);
  const { act } = terminal(w);
  await refuses(act, ["message", "1", "Yes."], /No agent of this task/);
  await refuses(act, ["check", "1"], /no answer of a final check/);
  await answer(w, question);
  await w.observe();
  const { shown } = await twice(act, "message", "1", "Yes, rename it.");
  assert.ok(shown.lines.includes("Your text: Yes, rename it."));
  await w.observe();
  assert.equal(w.state.sent.length, 1);
  assert.match(w.state.sent[0].prompt, /> Yes, rename it\./);
  await refuses(act, ["message", "1", "Yes."], /No agent of this task/);
});

test("check asks for one more final check", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  await twice(terminal(w).act, "check", "1", "Look at the rows.");
  const { events } = (await w.run()).checks!.at(-1)!;
  const last = events.at(-1)!;
  assert.ok(last.kind === "again");
  assert.equal(last.text, "Look at the rows.");
});

test("resume continues a workflow that stopped, and stop ends it", async (t) => {
  const w = await world(t, automatic);
  const request = await w.reviewing();
  const { act } = terminal(w);
  await refuses(act, ["resume", "1"], /no workflow that stopped/);
  w.end(review(request), { status: "failed" });
  await w.observe();
  const { shown } = await twice(act, "resume", "1");
  assert.match(shown.lines.join("\n"), /It stopped: .*The agent failed/);
  assert.match(await w.at(), /^waiting/);
  await twice(act, "stop", "1");
  assert.equal((await w.run()).dismissed, true);
});

test("stop ends an agent without a workflow, also by its ID", async (t) => {
  const w = await world(t);
  const one = await w.launch({ ...w.approved(), workflow: undefined });
  const agent = w.agent(one.requestId);
  const { act } = terminal(w);
  // Its tool cannot do it.
  await refuses(act, ["stop", "1"], /Nothing that works on this/);
  const stopped: string[] = [];
  w.services.orchestrators[0].stop = async ({ id }) => void stopped.push(id);
  await w.restart();
  await twice(act, "stop", "1");
  await twice(act, "stop", agent);
  assert.deepEqual(stopped, [agent, agent]);
});

test("retry sends the findings again, and never says that the owner did something", async (t) => {
  const l = await inFix(t);
  const { act } = terminal(l);
  await refuses(act, ["retry", "1"], /Nothing of this task waits/);
  l.end(l.author);
  await l.observe();
  await l.observe();
  const before = (await l.task()).local!;
  await twice(act, "retry", "1");
  const after = (await l.task()).local!;
  assert.equal(after.sends.length, before.sends.length + 1);
  assert.equal(after.secrets, before.secrets);
});

test("retry starts a part of a split again, and stop ends the split", async (t) => {
  const s = await splitWorld(t);
  await s.refine();
  const first = await s.current();
  s.w.end(s.w.agent(first));
  s.w.pass(5);
  await s.look();
  const { act } = terminal(s.w);
  const wanted = s.task;
  await twice(act, "retry", wanted);
  assert.notEqual(await s.current(), first);
  await twice(act, "stop", wanted);
  assert.equal((await s.shown()).state.kind, "over");
});

test("stop ends a design", async (t) => {
  const s = await studio(t);
  await s.designed();
  await twice(terminal(s).act, "stop", "1");
  assert.equal((await s.detail()).design.state.kind, "stopped");
});

test("message asks an agent to open the pull request of its work", async (t) => {
  const l = await local(t, { settings: { openPR: false, review: undefined } });
  await l.writes();
  await l.observe();
  await twice(terminal(l).act, "message", "1");
  assert.match(l.state.sent.at(-1)!.prompt, /open one pull request/);
});
