import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { results, type Results } from "../shared/schema/results.ts";
import { projectResults, resultsOf, workflowIn } from "../shared/results.ts";
import { answer, ask, merge, mergeable, verdictOf } from "./final.fixture.ts";
import { found, inReview, type Local, slow } from "./local.fixture.ts";
import { lead, thread, uuid } from "./workflows.fixture.ts";

const url = "https://github.com/example/app/pull/7";

const show = async (l: Local): Promise<Results> => {
  await l.noted();
  const { status, body } = await l.get("results?project=" + l.project.id);
  assert.equal(status, 200, JSON.stringify(body));
  return results.parse(body);
};

// Two reviewers found three problems, and one of them is not worth a change.
async function reviewed(t: TestContext, settings = {}) {
  const l = await inReview(t, {
    settings: { review: [uuid(2), uuid(5), uuid(6)], ...settings },
  });
  l.services.readAssignedPR = async () => undefined;
  l.state.listed = true;
  await l.reviews([found("The list is empty."), found("The name is wrong.")]);
  await l.reviews([found("A test is missing.", { type: "test" })], 1);
  await l.reviews([], 2);
  await l.observe();
  await l.fixes({ "The name is wrong.": "It comes from the design." });
  await l.observe();
  await l.opens({ unresolved: 0, ...mergeable });
  await l.observe();
  return l;
}

test("The results count each finding of a review in Ducky once", async (t) => {
  const l = await reviewed(t);
  const [one, two, three] = l.reviewers.map((r) => r.requestId);
  for (let i = 0; i < 2; i++) {
    const all = await show(l);
    assert.deepEqual(
      all.findings.map((f) => [f.id, f.stepId, f.fate, f.pull, f.url]),
      [
        [one + ".1", one, "fixed", 7, url],
        [one + ".2", one, "refused", 7, url],
        [two + ".1", two, "fixed", 7, url],
      ],
    );
    const step = (id: string) => all.steps.find((s) => s.id === id)!;
    for (const id of [one, two, three])
      assert.deepEqual([step(id).findings, step(id).pull], ["known", 7]);
    assert.deepEqual(resultsOf(all, uuid(6)).clean, [7]);
    assert.deepEqual(resultsOf(all, uuid(2)).clean, []);
    assert.doesNotMatch(JSON.stringify(all), /The list is empty|the design/);
    await l.restart();
  }
});

test("What GitHub adds later stands beside what Ducky has", async (t) => {
  const l = await reviewed(t);
  l.state.threads = [thread(11, { at: new Date().toISOString() })];
  l.pull({ updatedAt: new Date().toISOString(), unresolved: 1 });
  l.pass(3);
  await l.observe();
  const all = await show(l);
  assert.equal(all.findings.length, 4);
  assert.equal(all.findings.at(-1)!.id, "11");
});

test("The final check reads the findings of Ducky and judges them", async (t) => {
  const l = await reviewed(t, { final: lead });
  await l.observe();
  const { body, status } = await ask(l);
  assert.equal(status, 200, JSON.stringify(body));
  const { findings, fixed, open, refused } = body.review;
  assert.deepEqual([fixed, refused, open], [2, 1, 0]);
  assert.deepEqual(
    findings.map((f: { text: string; became: { state: string } }) => [
      ...[f.text, f.became.state],
    ]),
    [
      ["The list is empty.", "fixed"],
      ["The name is wrong.", "refused"],
      ["A test is missing.", "fixed"],
    ],
  );
  const { answer: said } = verdictOf(l, merge);
  assert.equal(said, "merge");
  await answer(l, merge);
  await l.observe();
  assert.equal((await show(l)).findings.length, 3);
});

test("A review and a correction that overlap count once", async (t) => {
  const l = await inReview(t, slow());
  l.services.readAssignedPR = async () => undefined;
  l.state.listed = true;
  const minute = 60_000;
  const began = Date.now();
  // Each end of an agent is a minute later.
  l.pass(4);
  await l.reviews([found("The list is empty.")]);
  await l.observe();
  assert.equal(Date.now() - began, 5 * minute);
  l.pass(7);
  await l.fixes();
  await l.observe();
  assert.equal(Date.now() - began, 13 * minute);
  // Ducky notes an end once the agent rests.
  l.pass(3);
  await l.observe();
  await l.noted();
  await l.reviews([], 1);
  await l.observe();
  assert.equal(Date.now() - began, 17 * minute);
  await l.opens({ unresolved: 0, ...mergeable });
  const mergedAt = new Date().toISOString();
  Object.assign(l.state, { pullState: "MERGED", mergedAt });
  await l.observe();
  const all = await show(l);
  const [work] = all.works;
  const steps = workflowIn(all, l.project.id);
  const worked = (step: string) => steps.find((s) => s.step === step)?.worked;
  // Two reviews of 5 and 17 minutes, and a correction of 8 of them.
  assert.deepEqual(
    [worked("review"), worked("fix")],
    [(5 + 17) * (minute / 2), 8 * minute],
  );
  // The whole time is the one of the clock, without the 8 minutes twice.
  assert.equal(
    projectResults(all, l.project.id).now.toMerge,
    Date.parse(mergedAt) - Date.parse(work.startedAt),
  );
});
