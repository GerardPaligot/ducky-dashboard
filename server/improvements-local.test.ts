import "../testing/setup.ts";
import assert from "node:assert/strict";
import { renameSync } from "node:fs";
import { test, type TestContext } from "node:test";
import { type LocalFinding } from "../shared/schema/local.ts";
import {
  answer,
  ask,
  back,
  checkers,
  merge,
  mergeable,
  setMerger,
} from "./final.fixture.ts";
import { found, inReview, setPlace, type Local } from "./local.fixture.ts";
import { fixesPath } from "../shared/local.ts";
import { lead, uuid, type World } from "./workflows.fixture.ts";

const bug = found("The list is empty.");
const missing = found("A test is missing.", { type: "test", kind: "test" });
const [long, name] = ["The name is long.", "The word is wrong."].map((text) =>
  found(text, { type: "style", kind: "improvement" }),
);

// A task whose project corrects only the bugs and the missing tests.
const onlyBugs = (
  t: TestContext,
  given: NonNullable<Parameters<typeof inReview>[1]> = {},
) =>
  inReview(t, {
    ...given,
    prepare: async (w: World) => {
      await setPlace(w, { corrects: "bugs" });
      await given.prepare?.(w);
    },
  });

// What the message about the findings has.
const asked = async (l: Local) =>
  (await ask(l, undefined, l.fixKey(), fixesPath)).body.findings.map(
    (f: LocalFinding) => f.text,
  );

const improve = async (l: Local, ...texts: (string | undefined)[]) =>
  l.post("workflows", {
    ...{ type: "improve", id: l.request.requestId },
    findings: (await l.findings())
      .filter((f) => texts.includes(f.text))
      .map((f) => f.id),
  });

test("By default, an improvement goes to the author like a bug", async (t) => {
  const l = await inReview(t);
  await l.reviews([bug, long]);
  await l.observe();
  assert.deepEqual(await asked(l), [bug.text, long.text]);
  assert.equal((await l.task()).local!.toRead, 0);
});

test("With only bugs and missing tests, an improvement holds nothing back", async (t) => {
  const l = await onlyBugs(t);
  await l.reviews([bug, missing, long]);
  await l.observe();
  assert.deepEqual(await asked(l), [bug.text, missing.text]);
  await l.fixes();
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  const { local } = await l.task();
  assert.deepEqual(
    [local!.toRead, local!.open, local!.fixedBugs, local!.fixedTests],
    [1, 0, 1, 1],
  );
  const { prompt } = l.state.sent.at(-1)!;
  assert.match(prompt, /1 improvement left to read/);
  assert.match(prompt, /The name is long\. Improvement, not asked for\./);
  // The proof stays in Ducky.
  assert.doesNotMatch(prompt, /so the page stays blank/);
});

test("With only improvements, nobody corrects and the task goes on", async (t) => {
  const l = await onlyBugs(t);
  await l.reviews([long, name]);
  const { length } = l.state.sent;
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  assert.equal(l.state.sent.length, length + 1);
  assert.match(l.state.sent.at(-1)!.prompt, /[Oo]pen the pull request/);
  await l.opens();
  assert.equal(await l.at(), "ready");
});

test("The choice of the start counts, and not the one of the project since", async (t) => {
  const l = await onlyBugs(t);
  await setPlace(l);
  await l.reviews([bug, long]);
  await l.observe();
  assert.deepEqual(await asked(l), [bug.text]);
});

test("A secret is never held, whatever its reviewer calls it", async (t) => {
  const l = await onlyBugs(t);
  const secret = found("A token is there.", { secret: true });
  const wrong = await l.sends([{ ...secret, kind: "improvement" }]);
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.problems[0].at, "findings.0.kind");
  await l.reviews([secret]);
  await l.observe();
  assert.deepEqual(await asked(l), [secret.text]);
  const [saved] = await l.findings();
  assert.deepEqual([saved.kind, saved.toRead], ["bug", undefined]);
});

for (const anyway of [false, true])
  test(`The owner sends an improvement${anyway ? " after going on anyway" : ""}, and another final check follows`, async (t) => {
    const l = await onlyBugs(t, {
      settings: { review: [uuid(2)], final: lead },
    });
    l.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
    await setMerger(l, "you");
    await l.reviews(anyway ? [bug, long, name] : [long, name]);
    await l.observe();
    if (anyway) {
      l.end(l.author);
      await l.observe();
      assert.equal((await l.goOn("anyway")).status, 200);
      await l.observe();
    }
    await l.opens(mergeable);
    await l.observe();
    assert.equal(checkers(l).length, 1, JSON.stringify(await l.task()));
    const { body } = await ask(l);
    const last = body.review.findings.at(-1);
    assert.deepEqual([last.kind, last.onlyToRead], ["improvement", true]);
    if (anyway) assert.deepEqual(body.review.findings[0].proof, bug.proof);
    await answer(l, merge);
    await l.observe();
    assert.equal(await l.at(), "ready");
    const { length } = l.state.sent;
    assert.equal((await improve(l, name.text)).status, 200);
    // The same click again finds nothing to send.
    assert.equal((await improve(l, name.text)).status, 409);
    await l.observe();
    assert.equal(l.state.sent.length, length + 1);
    assert.deepEqual(await asked(l), [name.text]);
    // The author sends its commit to the pull request too.
    l.pull({ headRefOid: await l.fixes() });
    await l.observe();
    const { local } = await l.task();
    assert.deepEqual([local!.toRead, local!.fixedImprovements], [1, 1]);
    await l.observe();
    assert.equal(checkers(l).length, 2);
    await answer(l, merge);
    await l.observe();
    assert.equal(await l.at(), "ready");
  });

test("The final check can send work back because of a held improvement", async (t) => {
  const l = await onlyBugs(t, { settings: { review: [uuid(2)], final: lead } });
  l.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(l, "lead");
  await l.reviews([long]);
  await l.observe();
  await l.opens(mergeable);
  await l.observe();
  const { length } = l.state.sent;
  await answer(l, { ...back, reason: "The long name is a real bug." });
  await l.observe();
  assert.equal(l.state.sent.length, length + 1);
  assert.match(l.state.sent.at(-1)!.prompt, /The long name is a real bug/);
  assert.equal(l.state.merges.length, 0);
});

test("Ducky refuses to send what it does not hold", async (t) => {
  const l = await onlyBugs(t);
  await l.reviews([bug, long]);
  await l.observe();
  // A bug goes to the author by itself.
  assert.equal((await improve(l, bug.text)).status, 409);
  const id = l.request.requestId;
  const unknown = [uuid(77) + ".1"];
  const send = (findings: string[]) =>
    l.post("workflows", { type: "improve", id, findings });
  assert.equal((await send(unknown)).status, 409);
  assert.equal((await send([])).status, 400);
  await l.post("workflows", { type: "stop", id });
  assert.equal((await improve(l, long.text)).status, 409);
});

test("Without somebody who corrects, no improvement can be sent", async (t) => {
  const l = await onlyBugs(t, {
    settings: { review: [uuid(2)], fix: undefined },
  });
  await l.reviews([long]);
  await l.observe();
  assert.equal(await l.at(), "waiting open");
  const { body, status } = await improve(l, long.text);
  assert.equal(status, 409);
  assert.match(body.error, /Nobody corrects the findings/);
});

// Its project has no code any more on this Mac, so Ducky reads nothing about the work.
for (const [days, again] of [
  [15, /14 days have passed/],
  [13, undefined],
] as const)
  test(`${days} days after the last click, a project that is not there ${again ? "ends the workflow" : "holds it"}`, async (t) => {
    const l = await onlyBugs(t);
    await l.reviews([long]);
    await l.observe();
    await l.opens();
    assert.equal(await l.at(), "ready");
    // The workflow is older than the click.
    l.pass(10 * 24 * 60);
    assert.equal((await improve(l, long.text)).status, 200);
    await l.observe();
    renameSync(l.root, l.root + "-away");
    l.pass(days * 24 * 60);
    await l.observe();
    const { state } = await l.run();
    if (again) assert.match(JSON.stringify(state), again);
    else assert.equal(state.kind, "waiting", JSON.stringify(state));
  });

test("No improvement can be sent after the workflow stopped", async (t) => {
  const l = await onlyBugs(t);
  await l.reviews([bug, long]);
  await l.observe();
  l.pass(15 * 24 * 60);
  await l.observe();
  assert.equal(await l.at(), "stopped fix");
  assert.equal((await improve(l, long.text)).status, 409);
});
