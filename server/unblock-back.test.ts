import "../testing/setup.ts";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { memory } from "./repositories.fixture.ts";
import { answer, ask, looks, question } from "./unblock.fixture.ts";
import { check, corrected, here, lands } from "./unblock-pushed.fixture.ts";

test("Work that the default branch has is blocked once, until the answer reaches its agent", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  await corrected(h);
  lands(h);
  w.state.answers[f.author] = question;
  await check(h, 3);
  assert.deepEqual((await l.at()).slice(0, 2), ["looking", "waiting open"]);
  const { body } = await ask(w);
  assert.equal(body.blockedStep.name, "Open the pull request");
  // Git says nothing for a moment.
  const answers = memory.fail("slow");
  t.after(answers);
  await check(h);
  answers();
  assert.equal((await l.at())[0], "looking");
  await answer(w);
  await check(h);
  const { blocks } = await l.task();
  assert.equal(blocks!.length, 1);
  assert.equal(blocks![0].place, "open");
  assert.equal(looks(w).length, 1);
  assert.equal(h.asked().length, 0);
  const last = w.state.sent.at(-1)!;
  assert.equal(last.id, l.author);
  assert.match(last.prompt, /^The Chief of Staff of this project answers/);
  // It got no permission to push.
  assert.match(last.prompt, /do not push it/);
});

test("A block that comes back while its agent did nothing waits for the owner", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  await corrected(h);
  lands(h);
  w.state.answers[f.author] = question;
  await check(h);
  // The Chief of Staff ends without an answer.
  w.end(w.agent(looks(w)[0].requestId));
  await check(h);
  assert.equal((await l.at())[0], "asks");
  const sent = w.state.sent.length;
  for (const times of ["once", "2 times", "3 times"]) {
    w.pass(15 * 24 * 60);
    await l.look();
    assert.match((await l.at())[1]!, /^stopped/);
    const resume = { type: "resume", id: l.id };
    assert.equal((await w.post("workflows", resume)).status, 200);
    await check(h, 2);
    assert.deepEqual(await l.at(), [
      ...["asks", "waiting open"],
      `This block came back ${times}, and its agent did nothing since. So the Chief of Staff does not look again.`,
    ]);
    const { blocks, state } = await l.task();
    assert.deepEqual([blocks!.length, blocks![0].events.length], [1, 1]);
    assert.ok(state.kind === "waiting" && state.you);
  }
  assert.deepEqual([looks(w).length, w.state.sent.length], [1, sent]);
  // The owner can still answer it.
  assert.equal(await l.reply("Write the missing part."), 200);
  await check(h);
  assert.match(w.state.sent.at(-1)!.prompt, /\n> Write the missing part\.\n/);
});

test("An agent that got an answer and wrote the same again is looked at again", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  await corrected(h);
  lands(h);
  w.state.answers[f.author] = question;
  await check(h);
  await answer(w);
  await check(h);
  l.stops(question);
  await check(h);
  const { blocks } = await l.task();
  assert.deepEqual(
    blocks!.map((b) => [b.back, b.events.at(-1)?.kind]),
    [
      [undefined, "over"],
      [undefined, undefined],
    ],
  );
  assert.equal(looks(w).length, 2);
  // The Chief of Staff reads where it was.
  const { earlierAnswers } = (await ask(w)).body;
  assert.equal(earlierAnswers[0].step, "Open the pull request");
});

test("An agent that you asked for the pull request meanwhile is looked at again", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  await corrected(h);
  lands(h);
  w.state.answers[f.author] = question;
  await check(h);
  w.end(w.agent(looks(w)[0].requestId));
  await check(h);
  w.pass(15 * 24 * 60);
  await l.look();
  f.change("src/new.ts");
  w.pass(3);
  // The page does not wait for what Git says of a new file.
  await w.read();
  await f.asksToOpen();
  rmSync(join(f.path, "src/new.ts"));
  l.stops(question);
  await w.post("workflows", { type: "resume", id: l.id });
  await check(h);
  const { blocks } = await l.task();
  assert.equal(blocks!.length, 2, JSON.stringify(await l.at()));
  assert.equal(looks(w).length, 2);
});

test("An agent that left nothing to review is blocked at the commit", async (t) => {
  const h = await here(t);
  h.l.stops();
  await check(h);
  assert.deepEqual((await h.l.at()).slice(0, 2), ["looking", "waiting commit"]);
  assert.equal(h.w.state.sent.length, 0);
});
