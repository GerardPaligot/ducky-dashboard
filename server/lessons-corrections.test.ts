import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { look, rule, start } from "./lessons.fixture.ts";

const taught = (corrections: string[], more: object = {}) => ({
  ...rule([], { corrections, ...more }),
  comments: undefined,
});

const never = "1970-01-01T00:00:00Z";

test("One correction is not enough to learn, two are, and one with Never again is", async (t) => {
  const l = await start(t, 0);
  const [one] = l.corrected("Please keep the clock in one zone.");
  const few = await l.learn();
  assert.equal(few.status, 409);
  assert.match(few.body.error, /no new corrections/);
  const [two] = l.corrected("The hour is wrong again in winter.");
  assert.equal((await l.learn()).status, 200);
  const { body } = await l.ask();
  assert.deepEqual(
    body.corrections.map((c: { id: string }) => c.id),
    [one, two],
  );
  assert.equal(body.corrections[0].asked, "Is it fine?");
  assert.match((await l.problems([taught([one])]))[0], /rules\.0\.corrections/);
  assert.match(
    (await l.problems([taught([one, "check:gone"])]))[0],
    /not in the list of Ducky/,
  );
  // The agent found that they are only questions.
  assert.equal((await l.ask({ rules: [] })).body.rules, 0);
  l.w.end(l.w.agent(l.learners()[0].requestId));
  assert.equal((await l.learn()).status, 409);
  assert.equal((await l.never(one)).status, 200);
  assert.equal((await l.learn()).status, 200);
  const [given] = (await l.ask()).body.corrections;
  assert.equal(given.never, true);
  assert.equal((await l.ask({ rules: [taught([one])] })).status, 200);
  const [found] = (await l.last())!.rules;
  assert.deepEqual(found.type === "add" && found.corrections, [
    { id: one, at: given.at, never: true },
  ]);
});

test("A rule never copies the words of the owner", async (t) => {
  const l = await start(t, 0);
  const said = "Never show the hour of another country to a person";
  const ids = l.corrected(said, "The hour is wrong again in winter.");
  await l.learn();
  for (const [field, more] of [
    ["text", { text: "Never show the HOUR of another country." }],
    ["why", { how: "text", why: "We show the hour of another country." }],
    ["replaces.text", { replaces: { file: "AGENTS.md", text: said } }],
  ] as const) {
    const [problem] = await l.problems([taught(ids, more)]);
    assert.ok(problem.startsWith(`rules.0.${field}: It copies words`), problem);
    assert.doesNotMatch(problem, /country/);
  }
  assert.equal((await l.ask({ rules: [taught(ids)] })).status, 200);
});

test("A private title is refused in why and in what a rule replaces", async (t) => {
  const l = await start(t);
  const title = "A new sample plan";
  l.w.sql("UPDATE projects SET taskSource='asana:project:70'");
  l.w.services.readProjectSources = async () => ({
    ...{ prs: [], tasks: [{ id: "123", title, url: "" }] },
    errors: {},
  });
  await l.learn();
  const pulls = [101, 102, 103];
  const replaces = { file: "docs/dates.md", text: "Use a zone." };
  for (const [field, more] of [
    ["why", { how: "text", why: title }],
    ["replaces.file", { replaces: { ...replaces, file: title } }],
    ["replaces.text", { replaces: { ...replaces, text: title } }],
  ] as const) {
    const said = await l.problems([rule(pulls, more)]);
    assert.equal(said.length, 1);
    assert.match(said[0], /the title of a task/);
    assert.ok(said[0].startsWith(`rules.0.${field}: `), said[0]);
  }
  assert.equal(
    (await l.ask({ rules: [rule(pulls, { replaces })] })).status,
    200,
  );
});

test("A lesson without pull requests skips none of them later", async (t) => {
  const l = await start(t, 2);
  l.corrected("Keep it in one zone.", "It is wrong again.");
  assert.equal((await l.learn()).status, 200);
  assert.deepEqual((await l.ask()).body.pullRequests, []);
  await l.ask({ rules: [] });
  const first = (await l.last())!;
  assert.deepEqual([first.pulls, first.read], [[], never]);
  l.w.end(l.w.agent(l.learners()[0].requestId));
  await look(l.w);
  // Its work counts as answered.
  const { agents } = await l.w.read();
  assert.equal(agents.at(-1)!.progress!.kind, "finished");
  l.merge(1);
  assert.equal((await l.learn()).status, 200);
  assert.deepEqual(
    (await l.ask()).body.pullRequests.map((p: { number: number }) => p.number),
    [103, 102, 101],
  );
  await l.ask({ rules: [] });
  const { read } = (await l.last())!;
  assert.equal(read, l.pulls[2].mergedAt);
  l.w.end(l.w.agent(l.learners()[1].requestId));
  // The next one keeps this time.
  l.corrected("The month is wrong.", "The year is wrong.");
  assert.equal((await l.learn()).status, 200);
  await l.ask({ rules: [] });
  assert.equal((await l.last())!.read, read);
});

test("A correction from before the last answered lesson is not new", async (t) => {
  const l = await start(t);
  // After the last merge, and before the lesson.
  l.corrected("Keep it in one zone.", "It is wrong again.");
  l.w.pass(1);
  await l.learn();
  await l.ask({ rules: [] });
  l.w.end(l.w.agent(l.learners()[0].requestId));
  assert.equal((await l.learn()).status, 409);
  l.corrected("The month is wrong.");
  assert.equal((await l.learn()).status, 200);
});

test("A refused rule comes back with twice the corrections, or with a new Never again", async (t) => {
  const l = await start(t, 0);
  const ids = l.corrected("Keep it in one zone.", "It is wrong again.");
  await l.taught([taught(ids)]);
  await l.decide(0, "refused");
  await l.close();
  const later = l.corrected("The month is wrong.", "The year is wrong.");
  await l.learn();
  const [{ id }] = (await l.ask()).body.refusedRules;
  const { body } = await l.ask({
    ...{ rules: [], again: [{ id, corrections: [later[0]] }] },
  });
  assert.equal(body.rules, 0);
  l.w.end(l.w.agent(l.learners().at(-1)!.requestId));
  await l.never(later[1]);
  await l.learn();
  const back = await l.ask({
    ...{ rules: [], again: [{ id, corrections: [later[1]] }] },
  });
  assert.equal(back.body.rules, 1);
  const [again] = (await l.last())!.rules;
  assert.equal(again.id, id);
  assert.equal("again" in again && again.again, true);
});

test("The page shows each correction once a rule has it, and every week still needs ten merges", async (t) => {
  const l = await start(t, 9);
  const { id: projectId } = l.w.project;
  const ids = l.corrected("Keep it in one zone.", "It is wrong again.");
  await l.never(ids[0]);
  await l.send({ type: "weekly", projectId, on: true });
  await look(l.w);
  assert.equal(l.learners().length, 0);
  const shown = async () =>
    (await l.w.get("lessons/corrections?project=" + projectId)).body as {
      id: string;
      never: boolean;
      used: boolean;
    }[];
  assert.deepEqual(
    (await shown()).map((c) => [c.id, c.never, c.used]),
    [
      [ids[1], false, false],
      [ids[0], true, false],
    ],
  );
  await l.taught([taught(ids)]);
  await l.decide(0, "accepted");
  assert.equal((await l.w.post("launch", await l.apply())).status, 200);
  assert.ok((await shown()).every((c) => c.used));
  assert.equal((await l.never(ids[0], false)).status, 409);
});
