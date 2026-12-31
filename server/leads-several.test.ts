import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { topicOf } from "../shared/roadmaps.ts";
import { after, leadWorld, otherLead, step } from "./roadmaps.fixture.ts";
import { accepted, refusedWith, several } from "./roadmaps-several.fixture.ts";

test("The Chief of Staff reads every plan with its ID, and what it can still add", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  await p.run("Speed", [step(1), step(2, { after: after("step-1") })]);
  const files = ["src/a.ts"];
  const waits = await p.waits("Speed", 2);
  await p.run("Search", [step(3, { ...waits, files })]);
  await p.version("Search", [step(3, { ...waits, files })]);
  await p.propose("Themes", [step(4)]);
  const { plans, places, proposals } = (await l.ask("GET")).body;
  const [speed, search] = [await p.plan("Speed"), await p.plan("Search")];
  const themes = await p.proposal("Themes");
  const read = (list: Record<string, unknown>[], more: string) =>
    list.map((r) => [r.id, r.name, r.state, r[more]]);
  assert.deepEqual(read(plans, "stepsThatYouCanAdd"), [
    [topicOf(speed), "Speed", "running", 28],
    [topicOf(search), "Search", "running", 29],
  ]);
  assert.deepEqual(read(proposals, "changes"), [
    [topicOf(search), "Search", "proposed", topicOf(search)],
    [topicOf(themes), "Themes", "proposed", undefined],
  ]);
  // The version is not one more plan.
  assert.equal(places.plansThatYouCanAdd, 2);
  assert.deepEqual(plans[1].steps[0].afterPlans, waits.afterPlans);
  assert.deepEqual(plans[1].steps[0].files, files);
});

test("The answer to a proposal says if it is a new plan or a version, and of which", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  const noteOf = async (rest: object) => {
    const answer = await l.propose([step(2)], rest);
    accepted(answer);
    return answer.body.note as string;
  };
  assert.match(await noteOf({ name: "Search" }), /a new plan, “Search”/);
  await p.run("Speed", [step(1)]);
  assert.match(await noteOf({}), /a new version of the plan “Speed”/);
  await p.run("Themes", [step(3)]);
  const answer = await l.propose([step(4)]);
  refusedWith(answer, /does not say which plan it is for/);
  for (const name of ["Speed", "Themes"])
    assert.ok(
      answer.body.error.includes(`“${name}” (${topicOf(await p.plan(name))})`),
    );
  refusedWith(
    await l.propose([step(4)], { name: "speed" }),
    /The plan “Speed” runs already\..*changes/,
  );
});

test("Neither the plans nor the refusals say anything of another project", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  const other = await otherLead(l);
  l.addTasks(8);
  accepted(await other.propose([step(8)]));
  accepted(await other.approve());
  await p.run("Speed of a@example.com", [step(1)]);
  await p.run("Search", [step(2)]);
  const { id } = (await other.approved())!;
  const all = await l.ask("GET");
  assert.equal(all.body.plans.length, 2);
  assert.doesNotMatch(JSON.stringify(all.body), new RegExp(id));
  assert.doesNotMatch(JSON.stringify(all.body), /a@example\.com/);
  // Its ID is unknown here, like any other one.
  const answer = await l.propose([step(3)], { changes: id });
  refusedWith(answer, /No plan that runs or waits has the ID/);
  const [problem] = await l.problems(
    [
      step(3, {
        afterPlans: [{ plan: id, step: "step-8", until: "merged" }],
      }),
    ],
    { name: "Themes" },
  );
  for (const text of [JSON.stringify(answer.body), problem])
    assert.doesNotMatch(text, /Issue 8|“Plan”/);
  // Its plan has the same task limit, but takes no place here.
  assert.equal(all.body.places.plansThatYouCanAdd, 3);
});

test("The agent of a step in each plan that needs the owner is read", async (t) => {
  const l = await leadWorld(t);
  const p = several(l);
  for (const [name, n] of [
    ["Speed", 1],
    ["Search", 2],
  ] as const) {
    await p.run(name, [step(n)]);
    const agent = l.w.agent((await p.step(name, n)).launchId);
    l.w.state.answers[agent] = "I failed in " + name;
    l.w.end(agent, { status: "failed" });
    await l.look();
  }
  const { plans } = (await l.ask("GET")).body;
  assert.deepEqual(
    plans.map(
      (r: { steps: Record<string, unknown>[] }) =>
        r.steps[0].lastAnswerOfItsAgent,
    ),
    ["I failed in Speed", "I failed in Search"],
  );
});
