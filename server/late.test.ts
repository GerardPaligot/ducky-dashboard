import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { lateLine } from "../shared/schema/later.ts";
import { type Results } from "../shared/schema/results.ts";
import { aloneWorld } from "./alone.fixture.ts";
import {
  answer,
  ask,
  back,
  checking,
  keyOf,
  merge,
  pushes,
  question,
} from "./final.fixture.ts";
import { asked, last, prompts } from "./late.fixture.ts";
import { goes, minutesTo } from "./later.fixture.ts";
import { reminders } from "./reminders.fixture.ts";
import { setAnswerer } from "./unblock.fixture.ts";
import { lead, type World } from "./workflows.fixture.ts";

// A question about finished work, when the owner does not answer: what the author gets, and who
// merges then. The `late-*` tests have its time, and what changes just before the message.

// The author pushes something after the message, and ends.
async function corrects(w: World & { request: { requestId: string } }) {
  w.pass(2);
  w.end(w.agent(w.request.requestId));
  pushes(w);
  await w.observe();
}

for (const by of ["later", "lead"] as const)
  test(`With "${by}", the author gets the recommendation after 4 hours, as it is and once`, async (t) => {
    const w = await asked(t, question, by);
    assert.equal(minutesTo((await last(w)).later!.until), 240);
    await goes(w, 18);
    assert.match(
      reminders(w)[0].body,
      /^Question of the Chief of Staff, 1\d minutes\. Ducky sends the work back at 13:\d\d\.$/,
    );
    await goes(w, 216);
    assert.deepEqual(prompts(w), []);
    await goes(w, 9);
    assert.equal(w.state.sent.length, 1);
    assert.ok(prompts(w)[0].includes(lateLine + "\n> Keep the old rows."));
    assert.doesNotMatch(prompts(w)[0], /The owner says/);
    assert.deepEqual(reminders(w), []);
    const { events } = await last(w);
    assert.deepEqual(
      events.map((e) => [e.kind, "late" in e && e.late]),
      [["sent", true]],
    );
    // Only the owner merges after it, also for an older release.
    await corrects(w);
    assert.equal((await w.run()).byYou, true);
    await answer(w, question);
    await goes(w, 300);
    assert.equal(w.state.sent.length, 1);
    assert.equal((await last(w)).later, undefined);
    assert.equal(await w.at(), "ready");
    // The owner wrote nothing, so the results count no change of theirs.
    const { body } = await w.get("results?project=" + w.project.id);
    const [work] = (body as Results).works;
    assert.deepEqual([work.sentBack, work.changes], [1, 0]);
  });

test("Ducky merges nothing after a message without the owner", async (t) => {
  const w = await asked(t);
  await goes(w, 245);
  await corrects(w);
  await answer(w, merge);
  await goes(w, 20);
  assert.deepEqual(w.state.merges, []);
  assert.equal(await w.at(), "ready");
});

test("The next check reads who recommended it, and not the words of the owner", async (t) => {
  const w = await asked(t);
  await goes(w, 245);
  await corrects(w);
  const { body } = await ask(w);
  const text = JSON.stringify(body);
  assert.match(text, /"recommended":"Keep the old rows\."/);
  assert.doesNotMatch(text, /"fromTheOwner":"Keep/);
});

test("Work that stays on its branch gets it too, and only for the same commit", async (t) => {
  const w = await aloneWorld(t, { settings: { final: lead } });
  await setAnswerer(w, "later");
  const l = await w.start();
  await l.writes();
  const first = await l.commits();
  await l.reviews();
  await l.observe();
  await l.observe();
  const asks = async (commit: string) => {
    const check = l.state.asked.at(-1)!;
    const { status } = await ask(
      ...([
        l,
        { ...question, commit, decisions: [], reason: "Read it." },
      ] as const),
      keyOf(check.prompt),
    );
    assert.equal(status, 200);
    l.end(l.agent(check.requestId));
    await l.observe();
  };
  await asks(first);
  const before = l.state.sent.length;
  const late = () =>
    l.state.sent.filter((s) => s.prompt.includes(lateLine)).length;
  await goes(l, 100);
  l.change("src/more.ts");
  const second = l.commit("More");
  await goes(l, 200);
  assert.equal(late(), 0);
  assert.equal(l.state.sent.length, before);
  await asks(second);
  await goes(l, 255);
  assert.equal(late(), 1);
  // An answer of the check merges nothing here either.
  assert.deepEqual(l.state.merges, []);
  assert.equal((await l.task()).byYou, true);
});

test("A check that sends the work back is as before", async (t) => {
  const w = await checking(t);
  await setAnswerer(w, "later");
  await answer(w, back);
  await w.observe();
  assert.match(prompts(w)[0], /The final check says:/);
});
