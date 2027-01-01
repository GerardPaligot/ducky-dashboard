import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { lateLine } from "../shared/schema/later.ts";
import {
  answer,
  checkers,
  lastState,
  merge,
  pushes,
  question,
} from "./final.fixture.ts";
import { asked, kinds, last, prompts } from "./late.fixture.ts";
import { goes } from "./later.fixture.ts";
import { outsideIn } from "./outside.fixture.ts";
import { setAnswerer } from "./unblock.fixture.ts";
import { type World } from "./workflows.fixture.ts";

// What changes, fails or stops while the message of a question about finished work goes out.

test("One failed read as the time ends gives no new hours", async (t) => {
  const w = await asked(t);
  await goes(w, 230);
  const texts = outsideIn(w);
  texts.all = Error("private");
  await goes(w, 20);
  assert.deepEqual(prompts(w), []);
  texts.all = "inside";
  await goes(w, 1);
  assert.equal(w.state.sent.length, 1);
});

test("A push just before the end sends nothing, and keeps the one time of the task", async (t) => {
  const w = await asked(t);
  const { readMergeFacts } = w.services;
  await goes(w, 232);
  // The page read the pull request before the push.
  w.services.readMergeFacts = async (...about) => {
    pushes(w);
    w.services.readMergeFacts = readMergeFacts;
    return readMergeFacts(...about);
  };
  await goes(w, 18);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [["outdated"], []]);
  assert.notEqual((await w.run()).byYou, true);
  await answer(w, question);
  await goes(w, 265);
  assert.equal(w.state.sent.length, 1);
});

test("A head that nobody can read sends nothing until the next check", async (t) => {
  const w = await asked(t);
  const { readMergeFacts } = w.services;
  w.services.readMergeFacts = async () => {
    throw Error("private");
  };
  await goes(w, 260);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [[]]);
  w.services.readMergeFacts = readMergeFacts;
  await goes(w, 1);
  assert.equal(w.state.sent.length, 1);
});

test("What the owner changes while Ducky reads the pull request counts", async (t) => {
  const w = await asked(t);
  const { readMergeFacts } = w.services;
  w.services.readMergeFacts = async (...about) => {
    await setAnswerer(w, "you");
    return readMergeFacts(...about);
  };
  await goes(w, 265);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [[]]);
});

test("A pull request that closed gets nothing", async (t) => {
  const w = await asked(t);
  const { readMergeFacts } = w.services;
  w.services.readMergeFacts = async (...about) => ({
    ...(await readMergeFacts(...about)),
    state: "CLOSED",
  });
  await goes(w, 260);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [[]]);
});

test("A recommendation that cannot start needs the owner, who then merges", async (t) => {
  const w = await asked(t);
  w.state.agents = w.state.agents.filter(
    (a) => a.id !== w.agent(w.request.requestId),
  );
  await goes(w, 245);
  assert.deepEqual(prompts(w), []);
  assert.match(
    await lastState(w),
    /^asks: Ducky could not send the recommendation/,
  );
  const { requestId: check } = await last(w);
  const { status } = await w.post("workflows", {
    ...{ type: "recheck", id: (await w.run()).id, check },
  });
  assert.equal(status, 200);
  await goes(w, 2);
  await answer(w, merge);
  await goes(w, 20);
  assert.deepEqual(w.state.merges, []);
});

// The event is there, and its message waits.
async function held(t: TestContext) {
  const w = await asked(t);
  await goes(w, 232);
  await w.post("plans", { type: "pause", paused: true });
  await goes(w, 12);
  assert.deepEqual(prompts(w), []);
  assert.deepEqual(await kinds(w), [["sent"]]);
  assert.notEqual((await w.run()).byYou, true);
  return w;
}

const goesOn = async (w: World) => {
  await w.post("plans", { type: "pause", paused: false });
  await goes(w, 2);
};

test("A restart between the change and the message sends it once", async (t) => {
  const w = await held(t);
  await w.restart();
  await goesOn(w);
  await w.restart();
  await goes(w, 2);
  assert.equal(w.state.sent.length, 1);
  assert.ok(prompts(w)[0].includes(lateLine));
  assert.equal((await w.run()).byYou, true);
});

test("A push between the change and the message ends it, and it counts for nothing", async (t) => {
  const w = await held(t);
  pushes(w);
  await goesOn(w);
  const [check] = (await w.run()).checks!;
  assert.deepEqual(
    check.events.map((e) => [e.kind, "unsent" in e && e.unsent]),
    [
      ["sent", false],
      ["outdated", true],
    ],
  );
  assert.deepEqual(prompts(w), []);
  assert.equal(checkers(w).length, 2);
  assert.notEqual((await w.run()).byYou, true);
  await answer(w, question);
  await goes(w, 265);
  assert.equal(w.state.sent.length, 1);
});
