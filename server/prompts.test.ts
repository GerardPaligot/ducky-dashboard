import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { firstTeam } from "../shared/start-build.ts";
import { type ApprovedLaunch } from "../shared/schema/launch.ts";
import { type PromptsRequest } from "../shared/schema/prompts.ts";
import { type Written } from "../shared/write-prompts.ts";
import { world } from "./workflows.fixture.ts";

// What the form knows of a launch, before the service writes its prompts.
function choicesOf({
  prompt: _,
  workflow = {},
  ...launch
}: ApprovedLaunch): PromptsRequest {
  const { conflicts, fix, local, open, review = [] } = workflow;
  const spare = crypto.randomUUID();
  return {
    ...{ kind: "start", launch },
    team: {
      choices: firstTeam,
      ids: {
        commit: local?.requestId ?? spare,
        open: open?.requestId ?? spare,
        fix: fix?.requestId ?? spare,
        conflicts: conflicts?.requestIds ?? [],
        review: Object.fromEntries(review.map((r) => [r.bot!.id, r.requestId])),
      },
      comments: review.find((r) => r.comments)?.comments,
    },
  };
}

test("The service writes the prompts of a form, and its click takes them as they are", async (t) => {
  const w = await world(t);
  const approved = w.approved();
  const asked = choicesOf(approved);
  const before = await w.post("prompts", asked);
  assert.equal(before.status, 200, JSON.stringify(before.body));
  const { call, prompts } = before.body as Written;
  assert.ok(call?.kind === "launch");
  assert.deepEqual(call.request, JSON.parse(JSON.stringify(approved)));
  assert.equal(prompts[0].text, approved.prompt);
  assert.equal(w.state.started.length, 0);

  // A reviewer that the form does not know yet never starts without its ID.
  assert.ok(asked.kind === "start" && asked.team);
  const ids = { ...asked.team.ids, review: {} };
  const old = await w.post("prompts", {
    ...asked,
    team: { ...asked.team, ids },
  });
  assert.equal(old.status, 409);
  assert.match(JSON.stringify(old.body), /The team of this project changed/);
  assert.equal((await w.post("prompts", { kind: "start" })).status, 400);

  const started = await w.post("launch", call.request);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  assert.equal(w.state.started.length, 1);
});

test("The service gives the first words of a run on a pull request", async (t) => {
  const w = await world(t);
  const url = "https://github.com/owner/app/pull/7";
  const first = async (pull: object) => {
    const { body } = await w.post("prompts", { kind: "first", pull });
    return (body as Written).prompts?.map((p) => p.text);
  };
  assert.deepEqual(await first({ url, headRefOid: "abc" }), [
    `Review ${url} at abc using gh.`,
  ]);
  assert.deepEqual(await first({ url }), [`Review ${url} using gh.`]);
  assert.equal(await first({ url, title: "Secret" }), undefined);
});

test("The prompts have what changed since the last ones", async (t) => {
  const w = await world(t);
  const asked = choicesOf(w.approved());
  const names = async () => {
    const { body, status } = await w.post("prompts", asked);
    assert.equal(status, 200, JSON.stringify(body));
    return (body as Written).prompts.map((p) => p.name);
  };
  const before = await names();
  assert.deepEqual(await names(), before);
  const gone = w.bots.find((b) => b.kind === "reviewer")!;
  await w.post("bots", { type: "delete", id: gone.id });
  assert.deepEqual([before.length, (await names()).length], [3, 1]);
});
