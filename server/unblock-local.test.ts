import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { fixesPath, reviewPath } from "../shared/local.ts";
import { ask as askWith, keyOf } from "./final.fixture.ts";
import {
  follow,
  found,
  setPlace,
  skip,
  withArchitect,
} from "./local.fixture.ts";
import { answer, ask, asks, looks, planned } from "./unblock.fixture.ts";
import { uuid, type World } from "./workflows.fixture.ts";

// The step of a plan whose bots review in Ducky.
async function here(t: TestContext, prepare?: (w: World) => unknown) {
  const l = await planned(t, {
    settings: { review: [uuid(2), uuid(5)] },
    async prepare(w) {
      await setPlace(w);
      await prepare?.(w);
    },
  });
  return { l, w: l.w, f: follow(l.w, l.id) };
}

type Here = Awaited<ReturnType<typeof here>>;

// The Chief of Staff looks at the agent that ended, answers it, and Ducky sends that.
async function unblocks({ l, w }: Here, name: string) {
  w.pass(3);
  await l.look();
  const count = looks(w).length;
  assert.ok(count, JSON.stringify(await l.at()));
  assert.equal((await ask(w)).body.blockedStep.name, name);
  await answer(w);
  await l.look();
  assert.equal(looks(w).length, count);
  const last = w.state.sent.at(-1)!;
  assert.match(last.prompt, /^The Chief of Staff of this project answers/);
  return last;
}

test("An agent that committed nothing gets an answer, and then commits", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  await f.writes();
  assert.equal(w.state.sent.length, 1, JSON.stringify(await l.at()));
  l.stops();
  const { id, prompt } = await unblocks(h, "Commit the work");
  assert.equal(id, l.author);
  // It still knows how to end.
  assert.match(prompt, /Ready for review: <commit SHA>/);
  assert.doesNotMatch(prompt, /open the pull request against/);
  await f.commits();
  assert.equal((await l.at())[1], "waiting review");
});

test("An Architect that sent nothing still knows its parts after an answer", async (t) => {
  const h = await here(t, withArchitect!.prepare);
  const { w, f } = h;
  await f.writes();
  await f.commits();
  const { requestId } = w.state.started.at(-1)!;
  w.state.answers[w.agent(requestId)] = "Must I start the app?";
  w.end(w.agent(requestId));
  const { prompt } = await unblocks(h, "Review it");
  assert.equal(prompt.split("also has exactly one part").length, 2);
  const own = keyOf(prompt);
  const finding = found("Two owners.");
  assert.equal((await f.sends([finding], own)).status, 400);
  const parted = { ...finding, part: "architecture" as const };
  assert.equal((await f.sends([parted], own)).status, 200);
});

test("A reviewer that sent nothing gets an answer with another key", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  await f.writes();
  await f.commits();
  await f.reviews([found("The list is empty.")]);
  const key = await f.reviewKey(1);
  const second = w.state.started.at(-1)!.requestId;
  w.state.answers[w.agent(second)] = "Must I start the app?";
  w.end(w.agent(second));
  const { id, prompt } = await unblocks(h, "Review it");
  assert.equal(id, w.agent(second));
  assert.ok(prompt.includes(reviewPath));
  // It still knows what a bug needs, and hears it once.
  assert.equal(prompt.split("Rules for each finding.").length, 2);
  const own = keyOf(prompt);
  assert.notEqual(own, key);
  assert.equal((await f.sends([], key)).status, 401);
  assert.equal((await f.sends([found("A test is missing.")], own)).status, 200);
  w.end(w.agent(second));
  await l.look();
  assert.equal((await l.at())[1], "waiting fix");
  assert.equal((await f.findings()).length, 2);
});

test("Who fixes the findings gets an answer with another key", async (t) => {
  const h = await here(t);
  const { l, w, f } = h;
  await f.writes();
  await f.commits();
  await f.reviews([found("The list is empty.")]);
  await f.reviews([], 1);
  await l.look();
  assert.equal((await l.at())[1], "waiting fix");
  const key = f.fixKey();
  l.stops("Which of the two lists?");
  const { id, prompt } = await unblocks(h, "Fix the findings");
  assert.equal(id, l.author);
  assert.ok(prompt.includes(fixesPath));
  assert.equal((await askWith(w, undefined, key, fixesPath)).status, 401);
  await f.fixes();
  await l.look();
  assert.equal((await l.at())[1], "waiting open");
  assert.match(w.state.sent.at(-1)!.prompt, /1 finding: 1 fixed\./);
});

test("A reviewer that starts later waits for the answer to who fixes", async (t) => {
  const h = await here(t, skip);
  const { l, w, f } = h;
  await f.writes();
  await f.commits();
  await f.reviews([found("The list is empty.")]);
  await l.look();
  assert.equal((await l.at())[1], "waiting fix");
  l.stops("Which of the two lists?");
  w.pass(3);
  await l.look();
  const { steps } = await l.task();
  const { requestId } = steps.filter((s) => s.id === "review")[1];
  const request = { type: "review", id: l.id, requestId };
  assert.equal((await w.post("workflows", request)).status, 200);
  await l.look();
  // The agent that looks at it still has its key.
  await answer(w);
  await l.look();
  assert.equal(looks(w).length, 1);
  assert.match(w.state.sent.at(-1)!.prompt, /^The Chief of Staff of this/);
  await f.fixes();
  w.pass(3);
  await l.look();
  assert.equal(w.state.started.at(-1)!.requestId, requestId);
});

test("A question about the commit goes to the owner, whose answer goes on", async (t) => {
  const { l, w, f } = await here(t);
  await f.writes();
  l.stops();
  w.pass(3);
  await l.look();
  await answer(w, asks);
  await l.look();
  assert.deepEqual((await l.at()).slice(0, 2), ["asks", "waiting commit"]);
  assert.equal(await l.reply("Keep them."), 200);
  await l.look();
  assert.match(w.state.sent.at(-1)!.prompt, /\n> Keep them\.\n/);
  await f.commits();
  assert.equal((await l.at())[1], "waiting review");
});
