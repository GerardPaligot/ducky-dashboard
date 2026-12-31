import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewPlaceOf } from "../shared/local.ts";
import { noChooser } from "../shared/reviewer-choice.ts";
import { teamId } from "../shared/schema/team.ts";
import { choosing, opened, questions, started } from "./choices.fixture.ts";
import {
  all,
  at,
  change,
  copy,
  post,
  refused,
  start,
  teamWorld,
  without,
  withTeam,
} from "./team.fixture.ts";
import { lead, type World } from "./workflows.fixture.ts";

const place = { in: "github", summary: true } as const;
const byLead = { ...place, chooses: "lead" } as const;

const chooserOf = async (w: World, sourceId: string) =>
  reviewPlaceOf((await w.read()).workflows?.places, sourceId).chooses;

test("A project that follows My team gets who chooses its reviewers", async (t) => {
  const { w, other, inTeam } = await withTeam(t);
  // The first project has every bot, and the other one goes without the Chief of Staff.
  await change(w, {
    type: "follow",
    team: teamId,
    projects: [
      await start(w, w.root),
      await start(w, other, ({ from }) =>
        from === inTeam(lead) ? { keep: true } : {},
      ),
    ],
  });
  assert.ok(!(await at(w, other)).bots.some((b) => b.kind === "chief"));
  await change(
    w,
    all({
      on: "workflow",
      request: { type: "place", sourceId: teamId, ...byLead },
    }),
  );
  for (const id of [teamId, w.root, other])
    assert.equal(await chooserOf(w, id), "lead", id);
});

test("A project without a Chief of Staff cannot get this setting, and keeps its others", async (t) => {
  const w = await choosing(t, { final: undefined }, null);
  const save = (value: object) =>
    w.post("workflows", { type: "place", sourceId: w.root, ...value });
  await refused(w, () => save(byLead), 409, noChooser);
  assert.equal((await save({ ...place, summary: false })).status, 200);
});

test("My team can have the setting without a Chief of Staff", async (t) => {
  const w = await teamWorld(t);
  await copy(w, without(lead));
  await post(w, "workflows", { type: "place", sourceId: teamId, ...byLead });
  assert.equal(await chooserOf(w, teamId), "lead");
});

test("The setting stays when the Chief of Staff leaves, and all the reviewers start", async (t) => {
  const w = await choosing(t);
  delete w.workflow.final;
  await post(w, "workflows", { type: "save", workflow: w.workflow });
  await post(w, "bots", { type: "delete", id: lead });
  await post(w, "workflows", {
    ...{ type: "place", sourceId: w.root },
    ...{ ...byLead, summary: false },
  });
  assert.equal(await chooserOf(w, w.root), "lead");
  const request = await opened(w);
  await w.observe();
  await w.observe();
  assert.deepEqual(started(w, request), [0, 1, 2]);
  assert.equal(questions(w).length, 0);
});

test("A change of the setting does not reach a task that started", async (t) => {
  const w = await choosing(t);
  const request = await w.launch();
  await post(w, "workflows", { type: "place", sourceId: w.root, ...place });
  await opened(w, request);
  await w.observe();
  await w.observe();
  assert.equal(questions(w).length, 1);
  assert.deepEqual(started(w, request), []);
});
