import assert from "node:assert/strict";
import { type TestContext } from "node:test";
import { answer, checking, question, written } from "./final.fixture.ts";
import { pair, reminders, until, wanted } from "./reminders.fixture.ts";
import { setAnswerer } from "./unblock.fixture.ts";
import { type World } from "./workflows.fixture.ts";

// A question about finished work, when the owner does not answer.

export const last = async (w: World) => (await w.run()).checks!.at(-1)!;

export const kinds = async (w: World) =>
  (await w.run()).checks!.map((c) => c.events.map((e) => e.kind));

export const prompts = (w: World) => w.state.sent.map((s) => s.prompt);

export async function asked(
  t: TestContext,
  verdict: Parameters<typeof answer>[1] = question,
  by: "you" | "later" | "lead" = "later",
  given: Parameters<typeof written>[1] = {},
) {
  const w = await checking(t, given);
  await setAnswerer(w, by);
  pair(w, wanted);
  until(w, 9);
  await answer(w, verdict);
  await w.observe();
  // The time begins at the first check after it is ready.
  await w.observe();
  reminders(w);
  assert.equal(await w.at(), "ready");
  return w;
}
