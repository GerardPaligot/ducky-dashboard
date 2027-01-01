import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { choicePath } from "../shared/reviewer-choice.ts";
import {
  asked,
  because,
  choicesOf,
  choosing,
  factsOf,
  questions,
  reply,
  rests,
} from "./choices.fixture.ts";
import { ask, checkers, keyOf } from "./final.fixture.ts";
import { createDucky } from "./server.ts";

test("The key opens nothing but its question", async (t) => {
  const w = await choosing(t);
  await asked(w);
  const key = keyOf(questions(w)[0].prompt);
  const { routes } = createDucky(w.services);
  const own =
    /^\/api\/(blocked|branch|check|comparison|compass\/agent|design-check|end|fixes|garden\/agent|judge|lead|lesson|own-bots\/agent|review|split|talk)(\/|$)/;
  for (const { method, path } of routes) {
    if (path === choicePath) continue;
    const { status } = await ask(
      ...([w, method === "POST" ? {} : undefined, key] as const),
      path.replace(/:\w+/, (await w.run()).id),
    );
    assert.equal(status, own.test(path) ? 401 : 403, `${method} ${path}`);
  }
  assert.equal((await reply(w, { reviewers: [] }, "x".repeat(43))).status, 401);
  // What the page has does not open it, and no paired device reaches it.
  const { csrf, origin } = w.page();
  const page = await fetch(origin + choicePath, {
    method: "POST",
    headers: {
      ...{ origin, "x-ducky-token": csrf, "content-type": "application/json" },
    },
    body: "{}",
  });
  assert.equal(page.status, 401);
  assert.equal(checkers(w).length, 0);
  assert.equal(choicesOf(w)[0].answer, undefined);
});

test("Ducky takes one answer, also after a lost response", async (t) => {
  const w = await choosing(t);
  await asked(w);
  const [{ id }, other] = factsOf(w).reviewers;
  const value = { reviewers: [{ id, needed: false, reason: because }] };
  assert.equal((await reply(w, value)).status, 200);
  assert.equal((await reply(w, value)).status, 200);
  const changed = await reply(w, {
    reviewers: [{ id: other.id, needed: false, reason: because }],
  });
  assert.equal(changed.status, 409);
  assert.deepEqual(choicesOf(w)[0].answer!.left, { [id]: because });
});

test("An answer after the end of its turn, or after 5 minutes, changes nothing", async (t) => {
  const value = { reviewers: [] };
  const w = await choosing(t);
  await asked(w);
  rests(w);
  assert.equal((await reply(w, value)).status, 401);
  await w.observe();
  assert.equal((await reply(w, value)).status, 401);
  assert.equal(choicesOf(w)[0].answer, undefined);
});

test("The key is in no record of Ducky, and the page gets no path of a file", async (t) => {
  const w = await choosing(t);
  await asked(w);
  const key = keyOf(questions(w)[0].prompt);
  const page = JSON.stringify(await w.read());
  assert.ok(!page.includes(key));
  assert.ok(!page.includes("src/app.ts"));
  const { assignments } = await w.read();
  assert.ok(assignments!.some((a) => a.asks === "reviewers"));
});
