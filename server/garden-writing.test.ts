import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answer,
  ask as check,
  checkers,
  mergeable,
  row,
  setMerger,
} from "./final.fixture.ts";
import { fixedCriteria } from "../shared/final.ts";
import { cleanup, enforced, gardener, observed } from "./garden.fixture.ts";
import { automatic, lead } from "./workflows.fixture.ts";

const title = "A private plan for orchids";

test("Each accepted cleanup has its own pull request, and the merge waits for the owner", async (t) => {
  const g = await gardener(t, {
    ...{ ...automatic, review: undefined, final: lead },
  });
  g.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setMerger(g, "lead");
  const [one, two] = await g.found([
    cleanup("Water once"),
    enforced("Sun light"),
  ]);
  const request = await g.accepting(one.id);
  assert.match(request.prompt, /> Keep one of them\./);
  assert.doesNotMatch(request.prompt, /Sun light/);
  assert.equal(request.workflow!.final!.byYou, true);
  // A page that leaves it out changes nothing.
  const { byYou: _, ...final } = request.workflow!.final!;
  const sly = { ...request, workflow: { ...request.workflow, final } };
  assert.equal((await g.post("launch", sly)).status, 409);
  assert.equal((await g.post("launch", request)).status, 200);
  const states = async () =>
    (await g.shown()).cleanups.map((c) => c.state.kind);
  assert.deepEqual(await states(), ["applied", "proposed"]);
  // The same one never has two.
  const twice = await g.accepting(two.id, { lessons: one.id });
  assert.notEqual((await g.post("launch", twice)).status, 200);
  g.write(request);
  g.openPull(request, mergeable);
  await observed(g);
  await observed(g);
  const [{ prompt }] = checkers(g);
  assert.match(prompt, /accepted one cleanup/);
  const { body } = await check(g);
  // The list has the criteria of a cleanup, and not those of the rules of the reviews.
  const { lines, onlyThese } = body.proof;
  assert.equal(onlyThese, true);
  const criteria = fixedCriteria({ cleanup: true });
  assert.deepEqual(
    lines.map((l: { about: string }) => l.about),
    criteria,
  );
  const [writer] = g.state.started.filter((s) =>
    s.prompt.includes("has only these, with their numbers:"),
  );
  assert.ok(writer.prompt.includes(`5. ${criteria[4]}`));
  assert.match(body.goal, /accepted one cleanup/);
  assert.equal(body.cleanup.title, "Water once");
  assert.deepEqual(body.rules, [
    {
      ...{ type: "add", text: "Only one file waters a plant." },
      ...{ file: "scripts/check.mjs", how: "check" },
    },
  ]);
  const proof = criteria.map((_, i) => row(i + 1));
  await answer(g, { answer: "merge", proof });
  g.end(g.agent(checkers(g)[0].requestId));
  for (let i = 0; i < 4; i++) await observed(g, 5);
  assert.deepEqual(g.state.merges, []);
  assert.equal((await g.run()).state.kind, "ready");
});

test("A cleanup of a text that something enforces brings no rule", async (t) => {
  const g = await gardener(t, automatic);
  const [one] = await g.found([enforced("Sun light")]);
  const request = await g.accepting(one.id);
  assert.match(request.prompt, /Remove only the text/);
  assert.equal((await g.post("launch", request)).status, 200);
});

test("A start that fails gives the cleanup back", async (t) => {
  const g = await gardener(t);
  const [one] = await g.found([cleanup("Water once")]);
  const request = await g.accepting(one.id);
  g.state.accounts = false;
  assert.notEqual((await g.post("launch", request)).status, 200);
  assert.equal((await g.shown()).cleanups[0].state.kind, "proposed");
});

test("Without a pull request, the owner shows the cleanup again or leaves it", async (t) => {
  const g = await gardener(t, automatic);
  const [one] = await g.found([cleanup("Water once")]);
  const { id } = one;
  const kind = async () => (await g.shown()).cleanups[0].state.kind;
  const accept = async () => {
    const request = await g.accepting(id);
    assert.equal((await g.post("launch", request)).status, 200);
    return g.agent(request.requestId);
  };
  const first = await accept();
  for (const type of ["reopen", "leave"] as const) {
    const early = await g.sendGarden({ type, id });
    assert.equal(early.status, 409);
    assert.match(early.body.error, /still/);
  }
  assert.match((await g.look()).body.error, /still does an accepted cleanup/);
  g.end(first, { status: "failed" });
  await observed(g, 5);
  assert.match((await g.look()).body.error, /Show it again or leave it/);
  assert.equal((await g.sendGarden({ type: "reopen", id })).status, 200);
  assert.equal(await kind(), "proposed");
  g.end(await accept(), { status: "failed" });
  await observed(g, 5);
  assert.equal((await g.sendGarden({ type: "leave", id })).status, 200);
  assert.equal(await kind(), "closed");
  // Nobody can resume the workflow of a cleanup that was left.
  const { runs } = (await g.read()).workflows!;
  assert.deepEqual(
    runs.filter((r) => !r.dismissed),
    [],
  );
  // It holds up no other look.
  assert.equal((await g.look()).status, 200);
});

test("A cleanup with a pull request cannot be left, also without a workflow", async (t) => {
  const g = await gardener(t);
  const [{ id }] = await g.found([cleanup("Water once")]);
  const request = { ...(await g.accepting(id)), workflow: undefined };
  // The page of an older version does not say what it is.
  const old = { ...request, cleanup: undefined };
  const refused = await g.post("launch", old);
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /accept this cleanup again/);
  assert.equal((await g.post("launch", request)).status, 200);
  g.write(request);
  g.openPull(request);
  g.end(g.agent(request.requestId));
  await observed(g, 10);
  await observed(g, 10);
  const left = await g.sendGarden({ type: "leave", id });
  assert.equal(left.status, 409);
  assert.match(left.body.error, /^#7 has this cleanup/);
});

test("The owner changes the words, but never to something private", async (t) => {
  const g = await gardener(t);
  const asana = g.inAsana(title);
  const [one, two] = await g.found([
    cleanup("Water once"),
    enforced("Sun light"),
  ]);
  const change = (id: string, what: string, rule?: string) =>
    g.sendGarden({ type: "change", id, what, rule });
  const said = async () => {
    const [{ rule, what }] = (await g.shown()).cleanups;
    return [what, rule!.text];
  };
  const before = await said();
  const secret = "ghp_" + "a1B2".repeat(9);
  for (const [what, rule] of [
    [`Do ${title}.`, "Fine."],
    ["Fine.", `Do ${title}.`],
    [`Use ${secret}.`, "Fine."],
    ["Fine.", `Use ${secret}.`],
  ]) {
    const { body, status } = await change(one.id, what, rule);
    assert.equal(status, 400);
    assert.ok(!body.error.includes(title) && !body.error.includes(secret));
  }
  assert.deepEqual(await said(), before);
  asana.down = true;
  const blind = await change(one.id, "Fine.", "Fine.");
  asana.down = false;
  assert.equal(blind.status, 502, JSON.stringify(blind.body));
  assert.deepEqual(await said(), before);
  assert.equal((await change(one.id, "Keep two.", "Two at most.")).status, 200);
  assert.deepEqual(await said(), ["Keep two.", "Two at most."]);
  assert.match((await change(two.id, "Fine.", "One.")).body.error, /no rule/);
  assert.equal((await change(two.id, "Fine.")).status, 200);
  // What the owner decided does not change any more.
  await g.sendGarden({ type: "refuse", id: one.id, refused: true });
  assert.equal((await change(one.id, "Later.")).status, 409);
});

test("A refusal can be taken back until the next look", async (t) => {
  const g = await gardener(t);
  const [{ id }] = await g.found([cleanup("Water once")]);
  const refuse = (refused: boolean) =>
    g.sendGarden({ type: "refuse", id, refused });
  await refuse(true);
  assert.equal((await refuse(true)).status, 409);
  assert.equal((await refuse(false)).status, 200);
  assert.equal((await g.shown()).cleanups[0].state.kind, "proposed");
  await refuse(true);
  assert.equal((await g.look()).status, 200);
  assert.match((await refuse(false)).body.error, /newer look/);
});
