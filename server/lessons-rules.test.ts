import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { partHead } from "../shared/parts.ts";
import {
  rulesWorld,
  still,
  withReturns,
  withRule,
  type RulesWorld,
} from "./learned-rules.fixture.ts";
import { createLearnedRules } from "./lessons-rules.ts";
import { day, idOf, look, rule } from "./lessons.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { openStores } from "./storage/index.ts";

const six = 6 * 60 + 1;

const numbersOf = async (g: RulesWorld, i = 0) => {
  const { before, since, state } = (await g.rules())[i];
  const seen = (c: typeof since) => [
    new Set(c.comments.map((x) => x.pull)).size,
    c.pulls.length,
  ];
  return { state, before: seen(before), since: seen(since) };
};

test("A merged rule has its numbers from before, and those of each look since", async (t) => {
  const { g, id, back, late, commit } = await withReturns(t);
  await look(g.w, six);
  assert.deepEqual((await g.rules())[0], {
    ...{ id, text: "Each date has a time zone.", how: "test", pull: 7 },
    ...{ file: "src/dates.test.ts", state: "early" },
    mergedAt: g.starts.get(7)!.mergedAt,
    since: { pulls: [], comments: [] },
    before: {
      pulls: Array.from({ length: 10 }, (_, i) => 101 + i),
      comments: [101, 102, 103].map((pull) => ({ id: idOf(pull), pull })),
    },
  });
  assert.equal(g.starts.get(7)!.commit, commit);
  assert.equal((await g.learn()).status, 200);
  const { followedRules } = await g.reads();
  assert.deepEqual(followedRules, [
    {
      ...{ id, text: "Each date has a time zone.", how: "test" },
      ...{ file: "src/dates.test.ts", state: "early", cameBack: [] },
      ...{ since: { count: 0, of: 0 }, before: { count: 3, of: 10 } },
    },
  ]);
  // Two are not enough to come back.
  const { body, status } = await g.ask({
    ...{ rules: [], followed: [still(id, back.slice(0, 2))] },
  });
  assert.equal(status, 200, JSON.stringify(body));
  assert.deepEqual(await numbersOf(g), {
    ...{ state: "less", since: [2, 10], before: [3, 10] },
  });
  assert.deepEqual((await g.rules())[0].since.pulls, late);
  const [{ projectId, states }] = (await g.all()).followed!;
  assert.equal(projectId, g.w.project.id);
  assert.deepEqual(states, { back: 0, early: 0, less: 1, never: 0, gone: 0 });
  // The next look adds to it.
  g.ends();
  g.work(3);
  assert.equal((await g.sends([], [still(id)])).status, 200);
  assert.deepEqual((await numbersOf(g)).since, [2, 13]);
});

test("Only work that began after the rule, on code that has it, counts", async (t) => {
  const { g, id, old } = await withRule(t);
  const early = g.starts.get(104)!.startedAt;
  // An old branch that was brought onto the new code, and new work on old code.
  const rebased = g.work(2, { seen: 2, startedAt: early });
  const behind = g.work(2, { seen: 2, from: old });
  const good = g.work(1, { seen: 1 });
  const all = [...rebased, ...behind, ...good];
  assert.equal((await g.sends([], [still(id, all)])).status, 200);
  const [{ since }] = await g.rules();
  assert.deepEqual(since, {
    pulls: good,
    comments: [{ id: idOf(good[0]), pull: good[0] }],
  });
});

test("Work that began on a commit that Git does not have cannot count, and stops nothing", async (t) => {
  const { g, id } = await withRule(t);
  g.work(1, { from: "f".repeat(40) });
  const good = g.work(2);
  assert.equal((await g.sends([], [still(id)])).status, 200);
  assert.deepEqual((await g.rules())[0].since.pulls, good);
});

test("Only a review of the same subject that ended, and that Ducky knows, counts", async (t) => {
  const { g, id } = await withRule(t);
  g.work(1, { use: "security-reviewer" });
  g.work(1, { use: null });
  g.work(1, { end: "failed" });
  g.work(1, { known: false });
  const good = g.work(1);
  assert.equal((await g.sends([], [still(id)])).status, 200);
  assert.deepEqual((await g.rules())[0].since.pulls, good);
});

// The review of this pull request belongs to a workflow, with this prompt. Without one, its
// final check asked for it.
function inWorkflow(g: RulesWorld, [pull]: number[], prompt?: string) {
  const id = crypto.randomUUID();
  const at = new Date().toISOString();
  const requestId = g.launches.get(pull)!;
  const own = {
    ...{ requestId, projectId: g.w.project.id, orchestrator: "paseo" },
    ...{ profile: "architecture-reviewer", provider: "codex", prompt },
    ...{ instructions: "", prNumber: pull },
  };
  const run = {
    ...{ id, projectId: g.w.project.id, taskId: "example/app#9", title: "Old" },
    ...{
      createdAt: at,
      dismissed: true,
      next: prompt ? { review: [own] } : {},
    },
    state: { kind: "ready", at, open: 0 },
  };
  g.w.sql("INSERT INTO workflowRuns VALUES (?,?)", id, JSON.stringify(run));
  g.w.sql(
    "UPDATE assignments SET record=json_set(record, '$.workflow', ?) WHERE requestId=?",
    ...[id, requestId],
  );
}

test("The part of an Architect counts for a rule of a Simplifier who left the workflow", async (t) => {
  const { g, id } = await withRule(t, {}, { use: "simplifier" });
  const parts = `${partHead("architecture")}\n${partHead("simplicity")}`;
  const asked = g.work(1, { use: "architecture-reviewer" });
  inWorkflow(g, asked, parts);
  inWorkflow(
    g,
    g.work(1, { use: "architecture-reviewer" }),
    partHead("documentation"),
  );
  // The final check asked for this one, so it looked only at its points.
  inWorkflow(g, g.work(1, { use: "simplifier" }));
  // Alone, it reviews only the architecture.
  g.work(1, { use: "architecture-reviewer" });
  assert.equal((await g.sends([], [still(id)])).status, 200);
  assert.deepEqual((await g.rules())[0].since.pulls, asked);
});

test("The part of a finding is the subject of a rule from an Architect", async (t) => {
  const { g, id } = await withRule(
    t,
    {},
    { use: "architecture-reviewer", part: "simplicity" },
  );
  const [good] = g.work(1, { use: "simplifier" });
  g.work(2, { use: "architecture-reviewer" });
  assert.equal((await g.sends([], [still(id)])).status, 200);
  assert.deepEqual((await g.rules())[0].since.pulls, [good]);
});

test("The time before a rule begins with the first look that has a comment of it", async (t) => {
  const g = await rulesWorld(t);
  g.work(4);
  await g.taught([]);
  const first = g.work(4, { seen: 3 });
  g.work(2, { use: "tester" });
  const { rules } = await g.taught([rule(first.slice(0, 3))]);
  await g.decide(0, "refused");
  await g.close();
  const second = g.work(3, { seen: 3 });
  await g.taught([], {
    again: [{ id: rules[0].id, comments: second.map(idOf) }],
  });
  await g.accepts();
  await look(g.w, six);
  assert.deepEqual((await numbersOf(g)).before, [6, 7]);
});

test("A rule without a subject gets it from the agent, and its numbers from before with it", async (t) => {
  const g = await rulesWorld(t);
  // Nobody knows who wrote these.
  const pulls = g.work(3, { seen: 3, use: null });
  g.work(2);
  const [said] = g.corrected("Please never log a full name anywhere.");
  await g.never(said);
  const { rules } = await g.taught([
    rule(pulls),
    {
      ...{ type: "add", how: "text", text: "Never log the name of a person." },
      ...{ file: "AGENTS.md", why: "No test sees it.", corrections: [said] },
    },
  ]);
  await g.accepts();
  g.work(3);
  assert.equal((await g.learn()).status, 200);
  const [one, two] = (await g.reads()).followedRules;
  assert.deepEqual([one.needsSubject, two.needsSubject], [true, true]);
  assert.deepEqual(one.before, { count: 0, of: 0 });
  const place = { file: "AGENTS.md", text: "never log the name" };
  const entries = [still(rules[0].id), still(rules[1].id, [], { place })];
  assert.deepEqual(await g.problems([], { followed: entries }), [
    "followed.0.subject: Ducky does not know the subject. Give one.",
    "followed.1.subject: Ducky does not know the subject. Give one.",
  ]);
  const { status } = await g.ask({
    rules: [],
    followed: entries.map((e) => ({ ...e, subject: "code" })),
  });
  assert.equal(status, 200);
  const found = await g.rules();
  // The comments were in pull requests without a review of the code.
  for (const { before, since } of found) {
    assert.deepEqual(before, { pulls: [104, 105], comments: [] });
    assert.equal(since.pulls.length, 3);
  }
});

test("Ducky asks for a merge without hurry, and not again once it has the rule", async (t) => {
  const g = await rulesWorld(t);
  await g.taught([rule(g.work(3, { seen: 3 }))]);
  await g.decide(0, "accepted");
  await g.opens();
  const asked: unknown[] = [];
  let count = 0;
  const { readOutcomes, readStarts } = g.w.services;
  g.work(3);
  assert.equal((await g.learn()).status, 200);
  g.w.services.readOutcomes = (repository, wanted, late) => {
    if (wanted.some((x) => x === 7 || String(x).startsWith("ducky/")))
      asked.push(late);
    return readOutcomes(repository, wanted, late);
  };
  g.w.services.readStarts = (...of) => {
    count++;
    return readStarts(...of);
  };
  // Its pull request is only open.
  assert.equal((await g.reads()).followedRules, undefined);
  assert.deepEqual([asked.splice(0), count], [[undefined], 0]);
  g.merges();
  assert.equal((await g.reads()).followedRules.length, 1);
  assert.deepEqual([asked.splice(0), count], [[undefined], 1]);
  await g.reads();
  assert.deepEqual([asked, count], [[], 1]);
});

test("A rule from an older version gets its numbers without a new look, once it is merged", async (t) => {
  const g = await rulesWorld(t);
  await g.taught([rule(g.work(3, { seen: 3 }))]);
  await g.decide(0, "accepted");
  await g.opens();
  await look(g.w, six);
  assert.deepEqual(await g.rules(), []);
  g.w.state.pullState = "CLOSED";
  await look(g.w, six);
  assert.deepEqual(await g.rules(), []);
  assert.equal((await g.all()).followed, undefined);
  g.merges();
  // Six hours did not pass.
  await look(g.w, 60);
  assert.deepEqual(await g.rules(), []);
  await look(g.w, 5 * 60);
  assert.deepEqual((await numbersOf(g)).before, [3, 3]);
});

test("Ducky looks for a merge only for some months, and also once the owner closed the card", async (t) => {
  const g = await rulesWorld(t);
  await g.taught([rule(g.work(3, { seen: 3 }))]);
  await g.decide(0, "accepted");
  await g.opens();
  await g.close();
  await look(g.w, 91 * day);
  g.merges();
  await look(g.w, six);
  assert.deepEqual(await g.rules(), []);
  // The next look still finds it.
  g.work(3);
  assert.equal((await g.learn()).status, 200);
  assert.equal((await g.reads()).followedRules.length, 1);
});

test("Without GitHub or Git, nothing is saved, and the next try works", async (t) => {
  const { g, id } = await withRule(t);
  g.work(3);
  assert.equal((await g.learn()).status, 200);
  const good = { rules: [], followed: [still(id)] };
  const fails = async (body?: object) => {
    const { body: said, status } = await g.ask(body);
    assert.equal(status, 502, JSON.stringify(said));
    assert.match(said.error, /in a minute/);
    assert.equal(await g.kind(), "working");
  };
  // The rule has no row yet, because no look came since its merge.
  const { readStarts } = g.w.services;
  g.w.services.readStarts = async () => {
    throw Error("private");
  };
  await fails();
  await fails(good);
  assert.deepEqual(await g.rules(), []);
  g.w.services.readStarts = readStarts;
  assert.equal((await g.reads()).followedRules.length, 1);
  g.w.services.readStarts = async () => {
    throw Error("private");
  };
  await fails(good);
  g.w.services.readStarts = readStarts;
  for (const name of [
    "defaultBranch",
    "textAt",
    "commitAt",
    "beyondRef",
  ] as const) {
    const again = memory.fail("slow", name);
    await fails(good);
    again();
  }
  // Git does not know the merge, so it cannot tell what contains it.
  const known = g.starts.get(7)!;
  g.w.sql(
    "UPDATE learnedRules SET record=json_set(record, '$.commit', ?)",
    "f".repeat(40),
  );
  await fails(good);
  assert.deepEqual((await g.rules())[0].since.pulls, []);
  g.w.sql(
    "UPDATE learnedRules SET record=json_set(record, '$.commit', ?)",
    known.commit!,
  );
  assert.equal((await g.ask(good)).status, 200);
  assert.equal((await g.rules())[0].since.pulls.length, 3);
});

async function inProject(t: TestContext, g: RulesWorld) {
  const stores = openStores(g.w.dbPath);
  t.after(() => stores.close());
  const { rulesInProject } = createLearnedRules(
    { services: g.w.services, stores },
    { show: () => Promise.reject(Error("Not here")) },
    () => Promise.reject(Error("Not here")),
  );
  return async () =>
    (await rulesInProject(g.w.project)).map(({ file, text }) => [file, text]);
}

test("The rules in the project are the merged ones whose words are still there", async (t) => {
  const g = await rulesWorld(t);
  const rules = await inProject(t, g);
  assert.deepEqual(await rules(), []);
  const { rules: found } = await g.taught([
    rule(g.work(10, { seen: 3 }).slice(0, 3)),
  ]);
  await g.decide(0, "accepted");
  await g.opens();
  await look(g.w, six);
  assert.deepEqual(await rules(), []);
  g.merges();
  await look(g.w, six);
  const text = "Each date has a time zone.";
  // No look placed it yet.
  g.change({
    "src/dates.test.ts": null,
    "src/zones.test.ts": "// Date zones.\n",
  });
  assert.deepEqual(await rules(), [["src/dates.test.ts", text]]);
  g.work(3);
  const at = { file: "src/zones.test.ts", text: "the zones of dates" };
  g.change({ [at.file]: "// The zones of dates.\n" });
  assert.equal(
    (await g.sends([], [still(found[0].id, [], { place: at })])).status,
    200,
  );
  assert.deepEqual(await rules(), [["src/zones.test.ts", text]]);
  const silent = memory.fail("slow", "textAt");
  await assert.rejects(rules());
  silent();
  // Too long to read, but it is there.
  g.change({ [at.file]: "x".repeat(70_000) });
  assert.equal((await rules()).length, 1);
  g.change({ [at.file]: "// Nothing.\n" });
  assert.deepEqual(await rules(), []);
});
