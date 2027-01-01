import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { profiles, canPost } from "../shared/schema/profiles.ts";
import { partHead } from "../shared/parts.ts";
import { type Run } from "../shared/schema/workflows.ts";
import { inReview, setPlace } from "./local.fixture.ts";
import {
  automatic,
  byHand,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";
import { guarded } from "./guarded.fixture.ts";
import { mergeable } from "./final.fixture.ts";
import { giveKinds } from "./finding-kinds.ts";

const head = "Rules for each finding.";
const toText = /Put every improvement in the text of the review/;
const times = (text: string, part: string) => text.split(part).length - 1;

const startOf = (w: Pick<World, "state">, id: string) =>
  w.state.started.find((s) => s.requestId === id)!.prompt;

const recordOf = async (w: Pick<World, "history">, id: string) =>
  (await w.history(id)).assignments.find((a) => a.requestId === id)!;

const onlyBugs = (w: World) => setPlace(w, { in: "github", corrects: "bugs" });

test("Each reviewer of a workflow gets the rules once, and no other agent does", async (t) => {
  for (const corrects of ["all", "bugs"] as const) {
    const w = await world(t, { ...automatic, review: [uuid(2), uuid(6)] });
    await guarded(w);
    if (corrects === "bugs") await onlyBugs(w);
    const { requestId, workflow } = await w.reviewing(mergeable);
    assert.equal(times(startOf(w, requestId), head), 0);
    assert.equal((await recordOf(w, requestId)).kinds, undefined);
    const [posts, silent, guardian] = workflow!.review!.map((r) => r.requestId);
    for (const id of [posts, silent, guardian]) {
      assert.equal(times(startOf(w, id), head), 1);
      assert.equal((await recordOf(w, id)).kinds, true);
    }
    assert.ok(startOf(w, posts).includes(`<!-- ducky:${posts} 1 bug -->`));
    assert.equal(toText.test(startOf(w, posts)), corrects === "bugs");
    // This one posts nothing.
    assert.doesNotMatch(startOf(w, silent), toText);
    assert.match(startOf(w, silent), /of each finding in your answer\./);
    t.mock.timers.reset();
  }
});

test("A review that the owner starts gets the rules, and leaves nothing to read", async (t) => {
  const w = await world(t, automatic);
  await onlyBugs(w);
  await w.reviewing(mergeable);
  const comments = { account: "sample-owner", audience: "public" } as const;
  const { requestId } = await byHand(w, "reviewer", "paseo", { comments });
  assert.equal(times(startOf(w, requestId), head), 1);
  assert.doesNotMatch(startOf(w, requestId), toText);
  assert.equal((await recordOf(w, requestId)).kinds, true);
});

test("A reviewer in Ducky gets the form of Ducky", async (t) => {
  const l = await inReview(t);
  const [{ requestId }] = l.reviewers;
  assert.match(startOf(l, requestId), /In the JSON, each finding also has/);
  assert.equal(times(startOf(l, requestId), head), 1);
});

test("Who the final check asks for a proof has all its findings corrected", () => {
  const [step, asked] = [uuid(90), uuid(91)];
  const comments = { account: "sample-owner", audience: "public" } as const;
  const run = {
    ...{ corrects: "bugs", next: { review: [{ requestId: step }] } },
  } as unknown as Run;
  const rules = (requestId: string) =>
    giveKinds(
      "Look.",
      { profile: "reviewer", requestId, comments },
      { inDucky: false, run },
    );
  assert.match(rules(step), toText);
  assert.doesNotMatch(rules(asked), toText);
});

test("Only who reviews in parts gets their rules, and not when it is asked for a proof", () => {
  const [step, asked] = [uuid(90), uuid(91)];
  const run = {
    next: { review: [{ requestId: step }] },
  } as unknown as Run;
  const rules = (prompt: string, requestId: string) =>
    giveKinds(
      prompt,
      { profile: "architecture-reviewer", requestId, comments: undefined },
      { inDucky: true, run },
    );
  const heads = `Look.\n${partHead("architecture")}: rules.\n${partHead("simplicity")}: code.`;
  const ruled = rules(heads, step);
  assert.match(ruled, /exactly one part: architecture, simplicity\./);
  assert.ok(ruled.indexOf(head) < ruled.indexOf("exactly one part"));
  assert.doesNotMatch(rules(heads, asked), /exactly one part/);
  assert.doesNotMatch(rules("Look.", step), /exactly one part/);
});

test("Each use that reviews has the rules of its own launch", () => {
  const requestId = uuid(90);
  for (const { id: profile } of profiles.filter((p) => canPost(p.id))) {
    const text = giveKinds(
      "Look.",
      { profile, requestId, comments: undefined },
      { inDucky: true },
    );
    assert.ok(text.startsWith("Look.\n" + head), profile);
  }
});
