import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { compassAgentPath } from "../shared/compass.ts";
import { asIs } from "./choices.ts";
import {
  garden,
  many,
  principle,
  principlesText,
  type Garden,
} from "./compass.fixture.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { openChoices } from "./storage/choices.ts";

type Given = { id: string; asked: string; said: string };
type Shown = { id: string; situation: string; options: string[] };

const options = ["Take it", "Change it", "Wait"];

// A project where Ducky kept `kept` decisions aside, and whose proposal is over.
async function tested(t: TestContext, decisions = 18) {
  const g = await garden(t);
  g.files({ "docs/principles.md": principlesText });
  g.decided([
    ...many(decisions),
    { id: "check:merge:merged", said: asIs.merge, click: true },
    { id: "design:one:approved", kind: "design", said: asIs.approve },
  ]);
  await g.proposed({});
  return g;
}

const last = (g: Garden) => g.compassAgents().at(-1)!;

const start = (g: Garden, proposal?: string) =>
  g.sendCompass({ type: "test", projectId: g.projectId, proposal });

// Waits for the agent that Ducky starts after an answer.
async function until(what: () => boolean) {
  // Real time, because a slow disk needs more turns.
  for (const end = performance.now() + 20_000; !what();) {
    assert.ok(performance.now() < end, "it took too long");
    await new Promise((done) => setImmediate(done));
  }
}

// The first agent answers: the owner chose the first option each time.
async function write(g: Garden, more: object[] = []) {
  const { decisions } = (await g.askAs()).body as { decisions: Given[] };
  const before = g.compassAgents().length;
  const answer = await g.askAs({
    cases: decisions.map(
      ({ id }, i) =>
        more[i] ?? {
          ...{ id, situation: `Situation ${i}`, options, chosen: 0 },
        },
    ),
  });
  return { ...{ answer, before, decisions } };
}

async function testing(g: Garden) {
  const { answer, before } = await write(g);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  await until(() => g.compassAgents().length > before);
  return (await g.askAs()).body as { cases: Shown[]; principles: string };
}

const choose = (cases: Shown[], pick: (i: number) => string, none = -1) => ({
  answers: cases.map(({ id, options }, i) => ({
    ...{ id, option: options.indexOf(pick(i)) },
    principle: i === none ? null : "offline first",
  })),
});

test("A second agent answers from the principles only, and Ducky compares", async (t) => {
  const g = await tested(t);
  const { kept } = await g.view();
  assert.equal(kept, 6);
  assert.equal((await start(g)).status, 200);
  assert.equal((await start(g)).status, 409);
  const { cases, principles, ...rest } = await testing(g);
  assert.deepEqual(Object.keys(rest), ["how"]);
  assert.equal(principles, principlesText);
  assert.equal(cases.length, 6);
  for (const one of cases) {
    // Nothing leads to the decision.
    assert.deepEqual(Object.keys(one), ["id", "situation", "options"]);
    assert.deepEqual(one.options.toSorted(), options.toSorted());
  }
  assert.doesNotMatch(
    last(g).prompt + JSON.stringify(cases),
    /check:|design:|Decision number|chosen/,
  );
  const wrong = await g.askAs({
    answers: cases.slice(1).map(({ id }) => ({
      ...{ id, option: 3, principle: "Unknown" },
    })),
  });
  assert.equal(wrong.status, 400);
  assert.match(JSON.stringify(wrong.body), /is missing/);
  assert.match(JSON.stringify(wrong.body), /No principle has this name/);
  assert.match(JSON.stringify(wrong.body), /No option has this place/);
  assert.doesNotMatch(JSON.stringify(wrong.body), /Take it/);
  const sent = choose(cases, (i) => options[i === 1 ? 1 : 0], 2);
  assert.equal((await g.askAs(sent)).status, 200);
  const { test: result } = await g.view();
  assert.deepEqual(
    [result!.like, result!.different, result!.none, result!.old],
    [4, 1, 1, false],
  );
  const [different] = result!.cases;
  assert.deepEqual(
    [different.owner, different.bot, different.principle],
    ["Take it", "Change it", "Offline first"],
  );
  // The files changed, so the result is old.
  g.files({ "docs/principles.md": principlesText + "\n" });
  assert.equal((await g.view()).test!.old, true);
});

test("The options come in another order", async (t) => {
  const g = await tested(t, 40);
  await start(g);
  const { cases } = await testing(g);
  assert.ok(cases.some((c) => c.options[0] !== options[0]));
});

for (const wrong of ["principle", "answer"] as const)
  test(`The owner says that the ${wrong} was wrong, and a later test does not ask it again`, async (t) => {
    const g = await tested(t, 24);
    await start(g);
    const { cases } = await testing(g);
    await g.askAs(choose(cases, (i) => options[i === 0 ? 1 : 0]));
    g.end(g.agent(last(g).requestId));
    const { test: result } = await g.view();
    const judge = () =>
      g.sendCompass({
        ...{ type: "judge", test: result!.id, case: result!.cases[0].id },
        wrong,
      });
    assert.equal((await judge()).status, 200);
    assert.equal((await judge()).status, 409);
    assert.equal((await g.view()).test!.cases[0].judged, wrong);
    // The situations are there already, so only the second agent starts.
    assert.equal((await start(g)).status, 200);
    const next = (await g.askAs()).body.cases as Shown[];
    assert.equal(next.length, cases.length - 1);
    g.end(g.agent(last(g).requestId));
    await g.propose();
    const corrections = async () =>
      ((await g.askAs()).body.decisions as { correction?: object }[]).flatMap(
        (d) => d.correction ?? [],
      );
    assert.deepEqual(
      await corrections(),
      wrong === "principle"
        ? [{ principle: "Offline first", ledTo: "Change it" }]
        : [],
    );
    // Once the file has other words for this principle, it is corrected.
    g.files({
      "docs/principles.md": principlesText.replace("a bigger app", "nothing"),
    });
    assert.deepEqual(await corrections(), []);
  });

test("Nothing is tested with fewer than five situations", async (t) => {
  const few = await tested(t, 8);
  assert.equal((await start(few)).status, 200);
  const { test: none } = await few.view();
  assert.ok(none!.state.kind === "stopped" && none!.state.few);
  assert.equal(few.compassAgents().length, 1);
});

test("A decision that nobody can ask is in no test", async (t) => {
  const g = await tested(t);
  await start(g);
  const { decisions } = (await g.askAs()).body as { decisions: Given[] };
  const { answer } = await write(
    g,
    decisions.slice(0, 2).map(({ id }) => ({ id, unusable: "One option." })),
  );
  assert.equal(answer.status, 200);
  const { kept, test: result } = await g.view();
  assert.ok(result!.state.kind === "stopped" && result!.state.few);
  assert.equal(kept, 4);
  const writer = g.agent(last(g).requestId);
  g.end(writer);
  const { agents } = await g.read();
  assert.equal(agents.find((a) => a.id === writer)!.progress!.kind, "finished");
  // Only the owner says that a decision is wrong, so the next proposal has them.
  const store = openChoices(g.dbPath);
  const uses = store.of(g.projectId).map((c) => c.use);
  store.close();
  assert.ok(!uses.includes("void"));
  assert.equal(uses.filter((u) => u === "given").length, 2);
});

test("Ducky checks the situations before anybody answers them", async (t) => {
  const g = await tested(t);
  await start(g);
  const { decisions } = (await g.askAs()).body as { decisions: Given[] };
  const { answer } = await write(g, [
    { ...{ id: decisions[0].id, situation: "x", options, chosen: 3 } },
    {
      ...{ id: decisions[1].id, situation: "/Users/someone/plants" },
      ...{ options: ["Same", "same!"], chosen: 0 },
    },
    { ...{ id: decisions[0].id, unusable: "twice" } },
  ]);
  assert.equal(answer.status, 400);
  const text = JSON.stringify(answer.body.problems);
  for (const pattern of [
    /No option has this place/,
    /Two options are the same/,
    /Leave that out/,
    /earlier one has this ID/,
    /is missing/,
  ])
    assert.match(text, pattern);
});

test("Accepted lines can be tested before their merge, and the result stays after it", async (t) => {
  const g = await garden(t);
  g.files({ "docs/principles.md": principlesText });
  g.decided(many(18));
  assert.equal((await g.propose()).status, 200);
  const { decisions } = (await g.askAs()).body as { decisions: Given[] };
  const sources = [{ choice: decisions[0].id }];
  await g.askAs({
    ...{ principles: [principle("One photo", sources)], goals: [] },
    questions: [],
  });
  g.end(g.agent(last(g).requestId));
  await g.decideAll();
  const { id } = (await g.view()).proposal!;
  assert.equal((await start(g, id)).status, 200);
  const { cases, principles } = await testing(g);
  assert.match(principles, /## One photo/);
  await g.askAs(choose(cases, () => options[0]));
  assert.equal((await g.view()).test!.old, false);
  assert.equal((await g.view()).testable, true);
  // The same while an agent writes them.
  const { status } = await g.post("launch", await g.applying());
  assert.equal(status, 200);
  assert.equal((await g.view()).testable, true);
  assert.equal((await g.view()).test!.old, false);
  g.files({ "docs/principles.md": principles });
  const merged = await g.view();
  assert.deepEqual([merged.test!.old, merged.testable], [false, false]);
  // A later change is not what was tested.
  g.files({
    "docs/principles.md": principles.replace("a bigger app", "nothing"),
  });
  assert.equal((await g.view()).test!.old, true);
});

test("The page alone sees a test, and an agent without its key nothing", async (t) => {
  const g = await tested(t);
  await start(g);
  const key = keyOf(last(g).prompt);
  assert.equal(
    (await ask(g, undefined, "a".repeat(43), compassAgentPath)).status,
    401,
  );
  assert.equal((await ask(g, undefined, key, "/api/snapshot")).status, 403);
  assert.equal(
    (await ask(g, undefined, key, "/api/compass?project=" + g.projectId))
      .status,
    403,
  );
});

test("An agent of a test is finished once Ducky has its answer, also after a later test", async (t) => {
  const g = await tested(t);
  const kindOf = async (requestId: string) =>
    (await g.read()).agents.find((a) => a.id === g.agent(requestId))!.progress!
      .kind;
  await start(g);
  const writer = last(g).requestId;
  const { cases } = await testing(g);
  const tester = last(g).requestId;
  g.end(g.agent(writer));
  g.end(g.agent(tester));
  assert.equal(await kindOf(writer), "finished");
  assert.notEqual(await kindOf(tester), "finished");
  await g.askAs(choose(cases, () => options[0]));
  assert.equal(await kindOf(tester), "finished");
  await start(g);
  assert.equal(await kindOf(writer), "finished");
  assert.equal(await kindOf(tester), "finished");
  // The next one has not answered.
  const next = last(g).requestId;
  g.end(g.agent(next));
  assert.notEqual(await kindOf(next), "finished");
});

test("A correction says what the test led to that the owner judged, not an earlier one", async (t) => {
  const g = await tested(t);
  await start(g);
  const { cases } = await testing(g);
  await g.askAs(choose(cases, () => options[0]));
  g.end(g.agent(last(g).requestId));
  await start(g);
  const again = (await g.askAs()).body.cases as Shown[];
  await g.askAs(choose(again, (i) => options[i === 0 ? 1 : 0]));
  g.end(g.agent(last(g).requestId));
  const { test: result } = await g.view();
  await g.sendCompass({
    ...{ type: "judge", test: result!.id, case: result!.cases[0].id },
    wrong: "principle",
  });
  await g.propose();
  const { decisions } = (await g.askAs()).body as {
    decisions: { correction?: { ledTo: string } }[];
  };
  assert.deepEqual(
    decisions.flatMap((d) => d.correction?.ledTo ?? []),
    ["Change it"],
  );
});
