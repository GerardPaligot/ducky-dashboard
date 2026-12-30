import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { answererOf } from "../shared/blocked.ts";
import { mergingOf } from "../shared/final.ts";
import { firstStart, outcomeOf } from "../shared/follow.ts";
import { type AnswererChoice } from "../shared/schema/blocks.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { teamId } from "../shared/schema/team.ts";
import { workflowOf } from "../shared/workflows-bots.ts";
import {
  copy,
  factsOf,
  follow,
  post,
  refused,
  send,
  teamWorld,
} from "./team.fixture.ts";
import { setAnswerer } from "./unblock.fixture.ts";
import { uuid, world, type World } from "./workflows.fixture.ts";

// A new project, after My team chose who answers a blocked agent. `before` is what the page
// knew when its form was open.
async function added(t: TestContext, by?: AnswererChoice) {
  const w = await teamWorld(t);
  await copy(w);
  if (by) await setAnswerer(w, by, teamId);
  const before = await w.read();
  const { sourceId } = await w.addProject();
  return { w, before, sourceId };
}

// Somebody there can answer an agent.
const withChief = (w: World, sourceId: string) =>
  post(w, "bots", {
    type: "save",
    bots: [
      {
        ...{ ...w.bots[0], id: uuid(60), sourceId, name: "Own Chief" },
        ...{ kind: "chief", instructions: "", comments: false },
      },
    ],
  });

// A project that an older release added.
const fromBefore = (w: World, sourceId: string) =>
  w.sql("DELETE FROM answering WHERE sourceId = ?", sourceId);

// The choice that is saved for a project, and what counts there.
async function answers(w: World, sourceId: string) {
  const { answering } = (await w.read()).workflows!;
  const { sourceId: _, ...row } = answering?.find(
    (a) => a.sourceId === sourceId,
  ) ?? { sourceId };
  return [row, answererOf(answering, sourceId)];
}

const first = [{ by: "you", first: true }, "you"];

// What the form of a new project sends once the project is there.
function sentBy(before: Snapshot, sourceId: string) {
  const request = {
    type: "follow" as const,
    projects: [firstStart(sourceId, before)],
  };
  const facts = { ...factsOf(before), isHere: () => true };
  const outcome = outcomeOf(request, before, facts);
  assert.ok(!("problem" in outcome), JSON.stringify(outcome));
  return { ...request, seen: outcome.seen } as const;
}

test("In a new installation, nothing important happens without the owner", async (t) => {
  const w = await world(t);
  const { sourceId } = await w.addProject();
  for (const place of [sourceId, teamId]) {
    const { workflows } = await w.read();
    assert.equal(mergingOf(workflows?.merging, place).by, "you");
    assert.equal(answererOf(workflows?.answering, place), "you");
    const workflow = workflowOf(workflows?.saved, place);
    assert.deepEqual([workflow.on, workflow.openPR], [false, false]);
  }
});

test("My team never gives a merge to a project", async (t) => {
  const { w, sourceId } = await added(t, "lead");
  assert.equal(
    mergingOf((await w.read()).workflows?.merging, w.root).by,
    "lead",
  );
  await refused(
    w,
    () =>
      w.post("workflows", { type: "merging", sourceId: teamId, by: "lead" }),
    403,
    /./,
  );
  await follow(w, sourceId);
  const { merging } = (await w.read()).workflows!;
  assert.equal(mergingOf(merging, sourceId).by, "you");
});

test("Only the owner answers a blocked agent of a new project", async (t) => {
  const { w, sourceId } = await added(t, "lead");
  assert.deepEqual(await answers(w, sourceId), first);
});

test("A new project that follows My team does as My team, also from an older form", async (t) => {
  const { w, before, sourceId } = await added(t, "lead");
  const { status, body } = await send(w, sentBy(before, sourceId));
  assert.equal(status, 200, JSON.stringify(body));
  assert.ok("saved" in body, JSON.stringify(body));
  assert.deepEqual(await answers(w, sourceId), [{}, "lead"]);
});

test("A new project keeps the first choice until it really follows My team", async (t) => {
  const { w, before, sourceId } = await added(t, "lead");
  const request = sentBy(before, sourceId);
  // The first try is refused, so the project does not follow.
  const { seen } = sentBy(await w.read(), w.root);
  const refusal = await send(w, { ...request, seen });
  assert.ok(refusal.body.confirm, JSON.stringify(refusal.body));
  assert.deepEqual(await answers(w, sourceId), first);
  assert.ok((await send(w, request)).body.saved);
  assert.deepEqual(await answers(w, sourceId), [{}, "lead"]);
});

for (const by of ["you", "lead"] as const)
  test(`The choice "${by}" of the owner stays when a new project follows`, async (t) => {
    // My team has the other one, so that a lost choice shows.
    const { w, sourceId } = await added(t, by === "you" ? "lead" : "you");
    await withChief(w, sourceId);
    await setAnswerer(w, by, sourceId);
    assert.deepEqual(await answers(w, sourceId), [{ by }, by]);
    await follow(w, sourceId);
    assert.deepEqual(await answers(w, sourceId), [{ by }, by]);
  });

test("A project from before the update keeps its choice, and gets none", async (t) => {
  const { w } = await added(t, "lead");
  fromBefore(w, w.root);
  assert.deepEqual(await answers(w, w.root), [{}, "lead"]);
  await follow(w, w.root);
  assert.deepEqual(await answers(w, w.root), [{}, "lead"]);
  await post(w, "team", { type: "stop", sourceId: w.root });
  await setAnswerer(w, "you");
  await follow(w, w.root);
  assert.deepEqual(await answers(w, w.root), [{ by: "you" }, "you"]);
});

test("A project that is added again keeps what it has", async (t) => {
  const { w, sourceId } = await added(t, "lead");
  const again = (id: string) =>
    post(w, "projects", {
      ...{ sourceId: id, workspaceId: id, tasks: { tracker: "github" } },
    });
  await withChief(w, sourceId);
  await setAnswerer(w, "lead", sourceId);
  await again(sourceId);
  assert.deepEqual(await answers(w, sourceId), [{ by: "lead" }, "lead"]);
  // One from before the update has no choice, and gets none.
  fromBefore(w, w.root);
  await again(w.root);
  assert.deepEqual(await answers(w, w.root), [{}, "lead"]);
});

test("While My team has no choice, a new project has the owner, following or not", async (t) => {
  const { w, sourceId } = await added(t);
  assert.deepEqual(await answers(w, sourceId), first);
  await follow(w, sourceId);
  assert.deepEqual(await answers(w, sourceId), [{}, "you"]);
});
