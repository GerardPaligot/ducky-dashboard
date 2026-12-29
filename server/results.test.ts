import "../testing/setup.ts";
import { approval, approving } from "./designs.fixture.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { launchesIn } from "../shared/marker.ts";
import {
  results,
  type Results,
  type ResultsRequest,
} from "../shared/schema/results.ts";
import { resultsOf } from "../shared/results.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import {
  answer,
  ask,
  back,
  checkers,
  merge,
  mergeable,
  pushes,
  question,
  verdictOf,
} from "./final.fixture.ts";
import { looking } from "./unblock.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import {
  automatic,
  byHand,
  lead,
  minute,
  thread,
  uuid,
  world,
} from "./workflows.fixture.ts";

const url = "https://github.com/example/app/pull/7";

type Told = Omit<ResultsRequest, "projectId"> & Record<string, unknown>;

// A workflow whose pull request is in the lists of GitHub, as with the real one.
async function start(t: TestContext, settings: Partial<Workflow> = {}) {
  const w = await world(t, { ...automatic, ...settings });
  w.state.listed = true;
  // GitHub says that it is not open any more.
  w.services.readAssignedPR = async () => undefined;
  const observe = async () => {
    await w.observe();
    await w.noted();
  };
  const show = async (): Promise<Results> => {
    const { status, body } = await w.get("results?project=" + w.project.id);
    assert.equal(status, 200, JSON.stringify(body));
    return results.parse(body);
  };
  return {
    w,
    observe,
    show,
    // Until the pull request is open and its reviewers can start.
    async opened() {
      const request = await w.launch();
      w.write(request);
      await w.observe();
      w.end(w.agent(request.requestId));
      w.openPull(request, { unresolved: 0, ...mergeable });
      await observe();
      return request.workflow!.review!.map((r) => r.requestId);
    },
    tell: (request: Told) =>
      w.post("results", { ...request, projectId: w.project.id }),
    // The comments change, so GitHub has another date for the pull request.
    comment(...threads: ReturnType<typeof thread>[]) {
      w.state.threads.push(...threads);
      w.pull({
        updatedAt: new Date().toISOString(),
        unresolved: w.state.threads.filter((t) => !t.resolved).length,
      });
    },
    // What it is about ends, and GitHub has had the time to show it.
    async rest(...agents: string[]) {
      for (const id of agents) w.end(id);
      w.pass(3);
      await observe();
    },
    launchId: (place: number) =>
      launchesIn(w.state.started[1 + place].prompt)[0],
  };
}

const now = () => new Date().toISOString();

const by = (launch: string | undefined, id: number, more = {}) =>
  thread(id, { launch, at: now(), ...more });

// Two reviewers work at the same time, on one account of GitHub.
async function reviewing(t: TestContext, settings: Partial<Workflow> = {}) {
  const f = await start(t, {
    ...{ review: [uuid(2), uuid(5)], fix: undefined },
    ...settings,
  });
  const request = await f.w.reviewing({ unresolved: 0, ...mergeable });
  await f.w.noted();
  const [first, second] = request.workflow!.review!.map((r) => r.requestId);
  return { ...f, request, first, second };
}

const stepOf = ({ steps }: Results, id: string) =>
  steps.find((s) => s.id === id)!;

test("Two reviewers at the same time each get their own findings", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  assert.deepEqual([f.launchId(0), f.launchId(1)], [first, second]);
  f.comment(by(first, 11), by(second, 12), by(first, 13));
  await f.rest(w.agent(first), w.agent(second));
  const found = await f.show();
  assert.deepEqual(
    found.findings.map((x) => [x.id, x.stepId, x.url, x.fate, x.importance]),
    [
      ["11", first, url + "#discussion_r11", "open", undefined],
      ["12", second, url + "#discussion_r12", "open", undefined],
      ["13", first, url + "#discussion_r13", "open", undefined],
    ],
  );
  const step = stepOf(found, first);
  assert.deepEqual(
    [step.botId, step.use, step.account, step.pull, step.end, step.findings],
    [uuid(2), "reviewer", "codex", 7, "finished", "known"],
  );
  assert.match(step.instructions!, /^[0-9a-f]{12}$/);
  assert.equal(resultsOf(found, uuid(2)).unjudged.length, 2);
  assert.deepEqual(
    found.pulls,
    [{ number: 7, url, state: "open", type: "feat", lines: 120, files: 3 }].map(
      (p) => ({ ...p, failures: 0 }),
    ),
  );
});

test("A review without findings is known only once GitHub was read after it", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  f.comment(by(second, 12));
  w.end(w.agent(first));
  w.end(w.agent(second));
  await f.observe();
  assert.equal(stepOf(await f.show(), first).end, "finished");
  w.pass(3);
  await f.observe();
  const found = await f.show();
  assert.equal(stepOf(found, first).findings, "known");
  assert.deepEqual(resultsOf(found, uuid(2)).clean, [7]);
  assert.deepEqual(resultsOf(found, uuid(5)).clean, []);
});

test("A comment without a mark has no known bot, and leaves the reviews in doubt", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  // The mark of a launch that reviews nothing here fits nobody either.
  f.comment(by(undefined, 11), by(f.request.requestId, 12));
  await f.rest(w.agent(first), w.agent(second));
  const found = await f.show();
  assert.deepEqual(
    found.findings.map((x) => x.stepId),
    [undefined, undefined],
  );
  assert.equal(stepOf(found, first).findings, "unsure");
  const own = resultsOf(found, uuid(2));
  assert.deepEqual([own.clean, own.unsure], [[], [7]]);
});

test("A finding without a line is known by its place in the text of the review", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  w.state.texts = [
    { id: "90.1", review: 90, at: now(), launch: first },
    { id: "90.2", review: 90, at: now(), launch: first },
  ];
  f.comment();
  await f.rest(w.agent(first), w.agent(second));
  const { findings } = await f.show();
  assert.deepEqual(
    findings.map((x) => [x.id, x.stepId, x.fate, x.url]),
    ["90.1", "90.2"].map((id) => [
      ...[id, first, "unknown", url + "#pullrequestreview-90"],
    ]),
  );
});

for (const use of ["tester", "test-checker", "interface-reviewer"] as const)
  test(`The text of a review by a ${use} is not a finding, and its comments are`, async (t) => {
    const f = await reviewing(t, { final: lead });
    const { w, first, second } = f;
    const { requestId } = await byHand(w, use);
    w.state.texts = [
      { id: "90.1", review: 90, at: now(), launch: requestId },
      { id: "91.1", review: 91, at: now(), launch: first },
    ];
    f.comment(by(requestId, 11));
    await f.rest(...[first, second, requestId].map((id) => w.agent(id)));
    w.pass(3);
    await f.observe();
    const { findings } = await f.show();
    assert.deepEqual(
      findings.map((x) => [x.id, x.stepId]),
      [
        ["11", requestId],
        ["91.1", first],
      ],
    );
    // The final check judges the same ones.
    assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
    const { body } = await ask(w);
    assert.deepEqual(body.findings.map((x: { id: string }) => x.id).sort(), [
      "11",
      "91.1",
    ]);
  });

test("The answer of the author says what became of a finding, and one commit can fix several", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  // The agent made the commit on this Mac. GitHub is not asked for its size.
  const text = Array.from({ length: 24 }, (_, i) => i + "\n").join("");
  writeFileSync(join(w.root, "fix.txt"), text);
  memory.add(w.root);
  const commit = memory.commit(w.root);
  const fixed = { resolved: true, answered: true, fix: commit.slice(0, 7) };
  f.comment(
    by(first, 11, fixed),
    by(second, 12, fixed),
    by(first, 13, { resolved: true, answered: true }),
    by(first, 14, { resolved: true }),
    by(first, 15),
  );
  await f.rest(w.agent(first), w.agent(second));
  const fates = async () =>
    (await f.show()).findings.map((x) => [x.fate, x.commit?.length, x.lines]);
  const expected = [
    ...[
      ["fixed", 40, 24],
      ["fixed", 40, 24],
    ],
    ...["refused", "closed", "open"].map((x) => [x, undefined, undefined]),
  ];
  assert.deepEqual(await fates(), expected);
  // Git forgets a commit some time after a rebase, and its size stays.
  t.after(memory.fail(128, "sizeOf"));
  f.comment();
  await f.observe();
  assert.deepEqual(await fates(), expected);
  // One that this Mac does not have is still a fix, without a size.
  w.pass(1);
  f.comment(by(first, 10, fixed));
  f.comment(by(first, 16, { ...fixed, fix: "d".repeat(9) }));
  await f.observe();
  const all = await fates();
  assert.deepEqual(all[0], ["fixed", 40, 24]);
  assert.deepEqual(all.at(-1), ["fixed", 9, undefined]);
});

test("A secret that was removed counts as fixed, also while its comment stays open", async (t) => {
  const f = await reviewing(t);
  const fix = "f".repeat(40);
  f.comment(by(f.first, 11, { fix, answered: true, comments: 2 }));
  await f.rest(f.w.agent(f.first), f.w.agent(f.second));
  const { findings } = await f.show();
  assert.deepEqual(
    findings.map((x) => [x.id, x.fate, x.commit]),
    [["11", "fixed", fix]],
  );
});

test("A reviewer that a condition skipped is not a review without findings", async (t) => {
  const f = await start(t, { review: [uuid(2), uuid(5)] });
  const { w } = f;
  const rule = { lines: 500 };
  const { status, body } = await w.post("workflows", {
    ...{ type: "rule", sourceId: w.root, botId: uuid(5), rule },
  });
  assert.equal(status, 200, JSON.stringify(body));
  const [reviewer, skipped] = await f.opened();
  await f.rest(w.agent(reviewer));
  const found = await f.show();
  const step = stepOf(found, skipped);
  assert.deepEqual(
    [step.end, step.botId, step.startedAt, step.findings, step.cost],
    ["skipped", uuid(5), undefined, undefined, undefined],
  );
  assert.match(step.reason!, /\w/);
  const { clean, ends, pulls, unsure } = resultsOf(found, uuid(5));
  assert.deepEqual([clean, unsure, pulls, ends.skipped], [[], [], [], 1]);
});

test("A reviewer that never started says so once its workflow ends", async (t) => {
  const f = await start(t);
  const request = await f.w.launch();
  const id = request.workflow!.review![0].requestId;
  await f.observe();
  assert.equal(stepOf(await f.show(), id), undefined);
  await f.w.post("workflows", { type: "stop", id: request.requestId });
  const step = stepOf(await f.show(), id);
  assert.deepEqual(
    [step.end, step.reason, step.pull],
    ["unstarted", "The workflow ended before its turn.", undefined],
  );
});

test("A final check that never started says so once its workflow ends", async (t) => {
  const f = await reviewing(t, { final: lead });
  const { id } = await f.w.run();
  const finals = async () =>
    (await f.show()).steps.filter((s) => s.botId === lead);
  assert.deepEqual(await finals(), []);
  await f.w.post("workflows", { type: "stop", id });
  assert.deepEqual(
    (await finals()).map((s) => [s.end, s.reason, s.pull, s.startedAt]),
    [["unstarted", "The workflow ended before its turn.", 7, undefined]],
  );
});

// Until the final check runs, with findings of two reviewers.
async function judging(t: TestContext) {
  const f = await reviewing(t, { final: lead });
  const { w, first, second } = f;
  f.comment(by(first, 11), by(second, 12), by(second, 13));
  await f.rest(w.agent(first), w.agent(second));
  w.pass(3);
  await f.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  return f;
}

const worth = ({ findings }: Results) =>
  findings.map((x) => [x.importance, x.problem, x.byYou]);

test("The final check says what each finding is worth, and which ones are the same", async (t) => {
  const f = await judging(t);
  // Somebody resolved the second one, and answered the third one.
  const [, second, third] = f.w.state.threads;
  second.resolved = true;
  third.answered = true;
  const { body } = await ask(f.w);
  assert.deepEqual(
    body.findings,
    [11, 12, 13].map((id) => ({
      id: String(id),
      link: `${url}#discussion_r${id}`,
      ...{ resolved: id === 12, answered: id === 13 },
    })),
  );
  const { status } = await ask(f.w, {
    ...verdictOf(f.w, question),
    findings: [
      { ids: ["12", 11], value: "bug" },
      { ids: ["13"], value: "none" },
    ],
  });
  assert.equal(status, 200);
  const found = await f.show();
  assert.deepEqual(worth(found), [
    ["bug", "11", undefined],
    ["bug", "11", undefined],
    ["none", "13", undefined],
  ]);
  // Two bots found the first problem, so only the last one is of one bot alone.
  assert.deepEqual(resultsOf(found, uuid(2)).only, []);
  assert.deepEqual(
    resultsOf(found, uuid(5)).only.map((x) => x.id),
    ["13"],
  );
  // The words of the check are in no table of the results.
  const db = new DatabaseSync(f.w.dbPath);
  const check = (await f.w.run()).checks![0];
  assert.ok(!("findings" in check.answer!));
  db.close();
});

for (const [name, list] of Object.entries({
  "no list": undefined,
  "a text": "all fine",
  "a finding that is not there": [{ ids: ["99"], value: "bug" }],
  "a finding twice": [
    { ids: ["11"], value: "bug" },
    { ids: ["11", "12"], value: "none" },
  ],
  "another value": [{ ids: ["11"], value: "great" }],
}))
  test(`An answer with ${name} counts, and judges nothing`, async (t) => {
    const f = await judging(t);
    const { body, status } = await ask(f.w, {
      ...verdictOf(f.w, merge),
      findings: list,
    });
    assert.equal(status, 200, JSON.stringify(body));
    assert.equal((await f.w.run()).checks![0].answer!.kind, "merge");
    assert.deepEqual(
      worth(await f.show()),
      Array(3).fill([undefined, undefined, undefined]),
    );
  });

test("What the owner corrects stays after another final check", async (t) => {
  const f = await judging(t);
  const { w } = f;
  const list = [
    { ids: ["11", "12"], value: "bug" },
    { ids: ["13"], value: "improvement" },
  ];
  await ask(w, { ...verdictOf(w, back), findings: list });
  const say = async (request: Told) =>
    assert.equal((await f.tell(request)).status, 200);
  // It is one problem, so its importance is one.
  await say({ type: "judge", pull: 7, id: "12", importance: "none" });
  assert.deepEqual(worth(await f.show()), [
    ["none", "11", true],
    ["none", "11", true],
    ["improvement", "13", undefined],
  ]);
  await say({ type: "group", pull: 7, id: "12", with: "13" });
  const mine = [
    ["none", "11", true],
    ["improvement", "12", true],
    ["improvement", "12", true],
  ];
  assert.deepEqual(worth(await f.show()), mine);
  // The next check says again what the first one said.
  w.end(w.agent(checkers(w)[0].requestId));
  await f.observe();
  w.pass(2);
  w.end(w.agent(f.request.requestId));
  pushes(w);
  await f.observe();
  assert.equal(checkers(w).length, 2, JSON.stringify((await w.run()).state));
  assert.equal(
    (await ask(w, { ...verdictOf(w, merge), findings: list })).status,
    200,
  );
  const found = await f.show();
  assert.deepEqual(worth(found), mine);
  const [work] = found.works;
  assert.deepEqual([work.sentBack, work.changes], [1, 0]);
  // On its own again.
  await say({ type: "group", pull: 7, id: "13" });
  assert.deepEqual(worth(await f.show()), [
    mine[0],
    ["improvement", "12", true],
    ["improvement", "13", true],
  ]);
  const wrong = await f.tell({
    ...{ type: "judge", pull: 7, id: "99", importance: "bug" },
  });
  assert.equal(wrong.status, 409);
});

test("A finding of the bot that does the final check is not judged by it", async (t) => {
  const f = await judging(t);
  const { w } = f;
  const own = (await w.run()).checks![0].requestId;
  // As if the same bot had also reviewed.
  const [review] = [f.first];
  w.sql(
    "UPDATE assignments SET record=json_set(record,'$.botId',?) WHERE requestId=?",
    ...[lead, review],
  );
  assert.ok(own);
  await ask(w, {
    ...verdictOf(w, question),
    findings: [
      { ids: ["11"], value: "bug" },
      { ids: ["12"], value: "bug" },
    ],
  });
  const worths = async () =>
    (await f.show()).findings.map((x) => [x.importance, x.problem]);
  assert.deepEqual(await worths(), [
    [undefined, "11"],
    ["bug", "12"],
    [undefined, undefined],
  ]);
});

test("The bot of the final check does not judge its own finding with the one of another bot", async (t) => {
  const f = await judging(t);
  f.w.sql(
    "UPDATE assignments SET record=json_set(record,'$.botId',?) WHERE requestId=?",
    ...[lead, f.first],
  );
  await ask(f.w, {
    ...verdictOf(f.w, question),
    findings: [{ ids: ["11", "12"], value: "bug" }],
  });
  assert.deepEqual(worth(await f.show()).slice(0, 2), [
    [undefined, "11", undefined],
    ["bug", "11", undefined],
  ]);
  // The owner can.
  await f.tell({ type: "judge", pull: 7, id: "11", importance: "none" });
  assert.deepEqual(worth(await f.show()).slice(0, 2), [
    ["none", "11", true],
    ["none", "11", true],
  ]);
});

test("A finding of the bot of the final check stays not judged when the owner only changes a group", async (t) => {
  const f = await judging(t);
  f.w.sql(
    "UPDATE assignments SET record=json_set(record,'$.botId',?) WHERE requestId=?",
    ...[lead, f.first],
  );
  await ask(f.w, {
    ...verdictOf(f.w, question),
    findings: [
      { ids: ["11", "12"], value: "bug" },
      { ids: ["13"], value: "test" },
    ],
  });
  const move = async (id: string, to?: string) => {
    const { status } = await f.tell({ type: "group", pull: 7, id, with: to });
    assert.equal(status, 200);
    return (await f.show()).findings.map((x) => [x.importance, x.problem]);
  };
  // Another one comes to its group, and leaves it.
  assert.deepEqual(await move("13", "11"), [
    [undefined, "11"],
    ["bug", "11"],
    ["bug", "11"],
  ]);
  assert.deepEqual(await move("12"), [
    [undefined, "11"],
    ["bug", "12"],
    ["bug", "11"],
  ]);
  // It moves itself.
  assert.deepEqual(await move("11", "12"), [
    [undefined, "11"],
    ["bug", "11"],
    ["bug", "13"],
  ]);
  assert.deepEqual(await move("11"), [
    [undefined, "11"],
    ["bug", "12"],
    ["bug", "13"],
  ]);
  // Once the owner said what it is worth, it moves as the others do.
  await f.tell({ type: "judge", pull: 7, id: "11", importance: "none" });
  assert.deepEqual((await move("11", "12"))[0], ["bug", "11"]);
});

test("A later final check keeps what it does not judge again", async (t) => {
  const f = await judging(t);
  const { w } = f;
  await ask(w, {
    ...verdictOf(w, back),
    findings: [
      { ids: ["11", "12"], value: "bug" },
      { ids: ["13"], value: "none" },
    ],
  });
  w.end(w.agent(checkers(w)[0].requestId));
  await f.observe();
  w.pass(2);
  w.end(w.agent(f.request.requestId));
  pushes(w);
  await f.observe();
  assert.equal(checkers(w).length, 2, JSON.stringify((await w.run()).state));
  const again = { ...verdictOf(w, merge), findings: [] };
  assert.equal((await ask(w, again)).status, 200);
  assert.deepEqual(worth(await f.show()), [
    ["bug", "11", undefined],
    ["bug", "11", undefined],
    ["none", "13", undefined],
  ]);
});

test("A final check asks GitHub once at each look what became of the findings", async (t) => {
  const f = await judging(t);
  const { w } = f;
  w.state.findingReads = 0;
  for (let i = 0; i < 3; i++)
    assert.equal((await ask(w)).body.findings.length, 3);
  assert.equal(w.state.findingReads, 3);
  w.pass(1);
  f.comment(by(f.first, 14));
  for (let i = 0; i < 2; i++)
    assert.equal((await ask(w)).body.findings.length, 4);
  assert.equal(w.state.findingReads, 5);
});

test("An end that its tool cannot tell is asked again, and a failed agent can go on", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  w.set(w.agent(first), { status: "failed" });
  w.state.completed = Error("private");
  await f.rest(w.agent(second));
  const ends = async () => {
    const found = await f.show();
    return [first, second].map((id) => stepOf(found, id).end);
  };
  assert.deepEqual((await ends())[0], "failed");
  w.state.completed = true;
  w.set(w.agent(first), { status: "running" });
  w.pass(25);
  await f.observe();
  f.comment(by(first, 11));
  await f.rest(w.agent(first));
  assert.deepEqual(await ends(), ["finished", "finished"]);
  const found = await f.show();
  assert.deepEqual(resultsOf(found, uuid(2)).pulls, [7]);
  assert.equal(stepOf(found, second).findings, "known");
});

test("A review that ends just before the merge still counts as one without findings", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  w.end(w.agent(first));
  w.end(w.agent(second));
  w.state.mergedAt = now();
  w.state.pullState = "MERGED";
  await f.observe();
  assert.equal(stepOf(await f.show(), first).findings, "unsure");
  w.pass(3);
  await f.observe();
  w.pass(3);
  await f.observe();
  const found = await f.show();
  assert.equal(stepOf(found, first).findings, "known");
  assert.deepEqual(resultsOf(found, uuid(2)).clean, [7]);
  w.state.findingReads = 0;
  w.pass(60);
  await f.observe();
  assert.equal(w.state.findingReads, 0);
});

test("Two questions at the same time are one wait", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  for (const id of [first, second]) w.set(w.agent(id), { status: "waiting" });
  await f.observe();
  w.pass(60);
  await f.observe();
  for (const id of [first, second]) w.set(w.agent(id), { status: "running" });
  await f.observe();
  const { steps, works } = await f.show();
  assert.equal(stepOf({ steps } as Results, second).asked, 60 * minute);
  assert.equal(works[0].questions, 2);
  const { you } = works[0].waited;
  assert.ok(you >= 60 * minute && you < 65 * minute, String(you));
});

test("Without a final check, CI that runs is not a wait for the owner", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  w.pull({ ci: "pending" });
  await f.rest(w.agent(first), w.agent(second));
  assert.equal(await w.at(), "ready");
  await f.observe();
  w.pass(60);
  await f.observe();
  w.pull({ ci: "passed" });
  await f.observe();
  w.pass(30);
  const { ci, you } = (await f.show()).works[0].waited;
  assert.ok(ci >= 60 * minute && ci < 65 * minute, String(ci));
  assert.ok(you >= 30 * minute && you < 35 * minute, String(you));
});

test("CI that runs before a final check is a wait for CI", async (t) => {
  const f = await reviewing(t, { final: lead });
  const { w, first, second } = f;
  w.pull({ ci: "pending" });
  await f.rest(w.agent(first), w.agent(second));
  assert.equal(await w.at(), "waiting final");
  w.pass(60);
  await f.observe();
  w.pull({ ci: "passed" });
  await f.observe();
  assert.equal(checkers(w).length, 1);
  const found = await f.show();
  const check = stepOf(found, checkers(w)[0].requestId);
  for (const { ci, you } of [found.works[0].waited, check.waited]) {
    assert.ok(ci >= 60 * minute && ci < 65 * minute, String(ci));
    assert.equal(you, 0);
  }
});

test("Nothing asks GitHub for a pull request that did not change, also after a restart", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  // With an open comment, the page itself reads it every five minutes.
  f.comment(by(first, 11, { resolved: true }));
  await f.rest(w.agent(first), w.agent(second));
  await f.observe();
  w.state.findingReads = 0;
  for (let i = 0; i < 3; i++) {
    w.pass(6);
    await f.observe();
    await f.show();
  }
  // The workflow is at rest too, so nobody asked.
  assert.equal(w.state.findingReads, 0);
  const before = await f.show();
  await w.restart();
  await f.observe();
  await f.show();
  assert.equal(w.state.findingReads, 0);
  assert.deepEqual(await f.show(), before);
  // One change is one read.
  f.comment(by(first, 12, { resolved: true }));
  w.pass(1);
  await f.observe();
  await f.observe();
  assert.equal(w.state.findingReads, 1);
  assert.equal((await f.show()).findings.length, 2);
});

test("A merge is read once, with its time, and the waits end with it", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  await f.rest(w.agent(first), w.agent(second));
  assert.equal(await w.at(), "ready");
  // It waits for the owner.
  w.pass(60);
  await f.observe();
  w.state.mergedAt = now();
  w.state.pullState = "MERGED";
  w.pass(5);
  w.state.findingReads = 0;
  await f.observe();
  const found = await f.show();
  assert.equal(found.pulls[0].state, "merged");
  assert.equal(found.pulls[0].mergedAt, w.state.mergedAt);
  const [work] = found.works;
  assert.ok(work.waited.you >= 60 * minute, String(work.waited.you));
  assert.ok(work.waited.you < 65 * minute, String(work.waited.you));
  const reads = w.state.findingReads;
  for (let i = 0; i < 3; i++) {
    w.pass(60);
    await f.observe();
  }
  assert.equal(w.state.findingReads, reads);
  assert.deepEqual((await f.show()).works, found.works);
});

test("A question of an agent is a wait for the owner, not work", async (t) => {
  const f = await start(t);
  const { w } = f;
  const request = await w.launch();
  const agent = w.agent(request.requestId);
  w.pass(10);
  w.set(agent, { status: "waiting" });
  await f.observe();
  w.pass(30);
  await f.observe();
  w.set(agent, { status: "running" });
  await f.observe();
  await w.restart();
  w.pass(5);
  w.write(request);
  w.pass(3);
  await f.observe();
  const found = await f.show();
  assert.equal(stepOf(found, request.requestId).asked, 30 * minute);
  assert.equal(found.works[0].questions, 1);
  assert.ok(found.works[0].waited.you >= 30 * minute);
});

test("A reviewer that waited for a place did not work meanwhile", async (t) => {
  const f = await start(t, { review: [uuid(2), uuid(5)] });
  const { w } = f;
  await w.limit({ type: "project", sourceId: w.root, running: 1 });
  const [first, second] = await f.opened();
  w.pass(20);
  await f.observe();
  await f.rest(w.agent(first));
  await f.rest(w.agent(second));
  const found = await f.show();
  assert.equal(stepOf(found, first).waited.place, 0);
  const { place } = stepOf(found, second).waited;
  assert.ok(place >= 20 * minute && place < 30 * minute, String(place));
});

test("A planned agent that waited for a place did not work meanwhile", async (t) => {
  const f = await start(t);
  const { w } = f;
  await w.limit({ type: "project", sourceId: w.root, running: 1 });
  const planned = (n: number, after: string) =>
    w.plan(after, {
      ...w.approved({ taskId: "example/app#" + n }),
      workflow: undefined,
    });
  const { requestId: first } = await planned(1, "one");
  const { requestId: second } = await planned(2, "two");
  // Plans that are ready at the same check take the place in any order.
  w.end("one");
  await f.observe();
  assert.deepEqual(
    w.state.started.map((s) => s.requestId),
    [first],
  );
  // Its condition is not a wait for a place.
  w.pass(30);
  w.end("two");
  await f.observe();
  w.pass(20);
  await f.observe();
  assert.equal(w.state.started.length, 1);
  w.end(w.agent(first));
  await f.observe();
  assert.equal(w.state.started.length, 2);
  const found = await f.show();
  assert.equal(stepOf(found, first).waited.place, 0);
  const { readyAt, startedAt, waited } = stepOf(found, second);
  const { place } = waited;
  assert.ok(place >= 20 * minute && place < 25 * minute, String(place));
  assert.equal(Date.parse(startedAt!) - Date.parse(readyAt!), place);
});

test("What the owner asked for and the fixes of conflicts count for their task", async (t) => {
  const f = await start(t, {
    ...{ review: undefined, conflicts: uuid(4), final: lead },
  });
  const { w } = f;
  const request = await w.launch();
  w.write(request);
  w.openPull(request, mergeable);
  await f.observe();
  await f.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  await answer(w, merge);
  await f.observe();
  const counts = async () => {
    const [work] = (await f.show()).works;
    return [work.changes, work.sentBack, work.conflicts];
  };
  assert.deepEqual(await counts(), [0, 0, 0]);
  // With words for the author, then with an agent on the pull request.
  const { id, checks } = await w.run();
  const { status } = await w.post("workflows", {
    ...{ type: "reply", id, check: checks![0].requestId, text: "Not yet." },
  });
  assert.equal(status, 200);
  await f.observe();
  assert.equal(w.state.sent.length, 1);
  assert.deepEqual(await counts(), [1, 0, 0]);
  w.end(w.agent(id));
  const { requestId } = await byHand(w, "review-fixer");
  await f.rest(w.agent(requestId));
  assert.equal(await w.at(), "ready");
  assert.deepEqual(await counts(), [2, 0, 0]);
  const before = w.state.started.length;
  w.pull({ conflicts: true, baseRefOid: "c".repeat(40), intoDefault: true });
  await f.observe();
  assert.equal(
    w.state.started.length,
    before + 1,
    JSON.stringify((await w.run()).state),
  );
  assert.deepEqual(await counts(), [2, 0, 1]);
});

test("A failed CI counts once for each commit", async (t) => {
  const f = await reviewing(t);
  const { w } = f;
  w.pull({ ci: "failed" });
  await f.observe();
  w.pass(5);
  await f.observe();
  assert.equal((await f.show()).pulls[0].failures, 1);
  w.pull({ headRefOid: "d".repeat(40) });
  w.pass(5);
  await f.observe();
  assert.equal((await f.show()).pulls[0].failures, 2);
});

test("New instructions of a bot make another version of it", async (t) => {
  const f = await start(t);
  const { w } = f;
  const versions = [];
  for (const instructions of ["Be brief.", " Be brief. ", "Be exact."]) {
    const bot = { ...w.bots[0], instructions };
    await w.post("bots", { type: "save", bots: [bot] });
    const request = w.approved({ bot: { id: bot.id, instructions } });
    await w.launch({ ...request, workflow: undefined });
    w.pass(1);
    versions.push(stepOf(await f.show(), request.requestId).instructions);
  }
  assert.equal(versions[0], versions[1]);
  assert.notEqual(versions[0], versions[2]);
});

test("The results stay when the bot, its agent and the project are gone", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  f.comment(by(first, 11));
  await f.rest(w.agent(first), w.agent(second));
  const before = await f.show();
  w.state.agents = [];
  const gone = await w.post("bots", { type: "delete", id: uuid(2) });
  assert.equal(gone.status, 200, JSON.stringify(gone.body));
  await f.observe();
  const after = await f.show();
  assert.deepEqual(after.findings, before.findings);
  assert.deepEqual(stepOf(after, first), stepOf(before, first));
});

test("What came before the update is not there", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  w.pass(5);
  // The update comes while the reviewers work.
  await w.restart(() =>
    w.sql("UPDATE resultSince SET at=?", new Date().toISOString()),
  );
  w.pass(1);
  f.comment(
    by(first, 11, { at: new Date(Date.now() - 60 * minute).toISOString() }),
  );
  await f.rest(w.agent(first), w.agent(second));
  const { findings, steps, works } = await f.show();
  assert.deepEqual([findings, steps, works], [[], [], []]);
});

test("The owner says what caused a problem, and can change it", async (t) => {
  const f = await start(t);
  const item = { taskId: "example/app#2" };
  const causes = async () =>
    (await f.show()).causes.map(({ cause, item }) => [item, cause]);
  await f.tell({ type: "cause", item, cause: 4 });
  await f.tell({ type: "cause", item, cause: 4 });
  await f.tell({ type: "cause", item: { pull: 9 }, cause: 4 });
  assert.deepEqual(
    new Set(await causes()),
    new Set([
      [item, 4],
      [{ pull: 9 }, 4],
    ]),
  );
  await f.tell({ type: "cause", item, cause: 5 });
  await f.tell({ type: "cause", item: { pull: 9 } });
  assert.deepEqual(await causes(), [[item, 5]]);
  const own = await f.tell({ type: "cause", item: { pull: 9 }, cause: 9 });
  assert.equal(own.status, 400);
});

test("The pull requests that last changed the lines are only a proposal", async (t) => {
  const f = await reviewing(t);
  const { w } = f;
  const suspects = (pull = 7) =>
    w.get(`results/suspects?project=${w.project.id}&pull=${pull}`);
  // The default branch, with the pull requests that it got.
  const main = "refs/remotes/origin/main";
  const land = (title: string) => {
    const id = memory.commitOn(w.root, "origin/main", title);
    memory.setRef(w.root, main, id);
    return id;
  };
  const [three, five, again, hand] = [
    "Add the tabs (#3)",
    "Merge pull request #5 from example/topic",
    "Rename the tabs (#3)",
    "By hand",
  ].map(land);
  const head = memory.commitOn(w.root, "origin/main", "Work");
  memory.setRef(w.root, "refs/heads/" + w.branchOf(f.request), head);
  // Git in memory does not know who wrote a line.
  const { git } = w.services;
  const asked: string[][] = [];
  const lines = [...Array(9).fill(five), three, three, again, hand, hand];
  w.services.git = {
    ...git,
    async replacedIn(_, from, to) {
      asked.push([from, to]);
      return new Map([
        ["tabs.ts", ["1,14"]],
        ["new.ts", []],
      ]);
    },
    blame: async () => lines,
  };
  await w.restart();
  const found = {
    pulls: [
      { number: 5, lines: 9 },
      { number: 3, lines: 3 },
    ],
  };
  assert.deepEqual((await suspects()).body, found);
  assert.deepEqual((await f.show()).causes, []);
  // One that is merged is read from the default branch, even without its own commits.
  asked.length = 0;
  const landed = land("Repair the tabs (#99)");
  assert.deepEqual((await suspects(99)).body, found);
  assert.deepEqual(asked, [[hand, landed]]);
  w.services.git = { ...git, replacedIn: () => Promise.reject(Error("x")) };
  await w.restart();
  const failed = await suspects();
  assert.equal(failed.status, 409);
  assert.match(failed.body.error, /Enter the number yourself/);
});

test("A message to an agent from before the update counts for the bot of that agent", async (t) => {
  const f = await start(t, { on: false });
  const { w } = f;
  const { requestId } = await w.launch({
    ...w.approved(),
    workflow: undefined,
  });
  const agent = w.agent(requestId);
  w.pass(5);
  w.end(agent);
  w.pass(5);
  await w.restart(() =>
    w.sql("UPDATE resultSince SET at=?", new Date().toISOString()),
  );
  w.pass(5);
  const message = w.approved({
    ...{ existingAgentId: agent, account: undefined, bot: undefined },
  });
  await w.launch({ ...message, workflow: undefined });
  await f.observe();
  const { steps } = await f.show();
  assert.deepEqual(
    steps.map((s) => [s.id, s.botId]),
    [[message.requestId, uuid(1)]],
  );
});

test("What the owner judged apart keeps its importance when a later check puts it together", async (t) => {
  const f = await judging(t);
  const { w } = f;
  const list = [
    { ids: ["11"], value: "test" },
    { ids: ["12"], value: "test" },
  ];
  await ask(w, { ...verdictOf(w, question), findings: list });
  for (const [id, importance] of [
    ["11", "none"],
    ["12", "bug"],
  ])
    await f.tell({ type: "judge", pull: 7, id, importance });
  w.sql(
    "UPDATE resultJudgments SET problem='11' WHERE by=? AND id='12'",
    "check",
  );
  assert.deepEqual(worth(await f.show()).slice(0, 2), [
    ["none", "11", true],
    ["bug", "11", true],
  ]);
  // Moving another one there changes none of them.
  await f.tell({ type: "group", pull: 7, id: "13", with: "11" });
  assert.deepEqual(worth(await f.show()), [
    ["none", "11", true],
    ["bug", "11", true],
    ["none", "11", true],
  ]);
});

test("The question of a final check waits for the owner until something happens to it", async (t) => {
  const f = await judging(t);
  const { w } = f;
  await ask(w, verdictOf(w, question));
  w.end(w.agent(checkers(w)[0].requestId));
  await f.observe();
  w.pass(45);
  await f.observe();
  const { asked, questions } = (await f.show()).works[0];
  assert.equal(questions, 1);
  assert.ok(asked >= 45 * minute && asked < 50 * minute, String(asked));
  w.state.mergedAt = now();
  w.state.pullState = "MERGED";
  w.pass(30);
  await f.observe();
  const [work] = (await f.show()).works;
  assert.deepEqual([work.questions, work.asked], [1, asked]);
  assert.ok(work.waited.you >= work.asked);
});

test("The panel of a task gets only what is about it", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  f.comment(by(first, 11));
  await f.rest(w.agent(first), w.agent(second));
  const all = await f.show();
  const read = async (query: string) =>
    results.parse(
      (await w.get(`results?project=${w.project.id}&${query}`)).body,
    );
  const taskId = encodeURIComponent(all.works[0].taskId!);
  for (const query of [`task=${taskId}&pulls=`, "pulls=7"]) {
    const found = await read(query);
    assert.deepEqual(
      [found.findings, found.pulls, found.works],
      [all.findings, all.pulls, all.works],
    );
    assert.equal(found.steps.length, all.steps.length, query);
  }
  const other = await read("task=example%2Fapp%236&pulls=8");
  assert.deepEqual(
    [other.findings, other.pulls, other.steps, other.works],
    [[], [], [], []],
  );
});

test("A review of the owner counts for its bot too, and one that posts nothing is private", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  await f.rest(w.agent(first), w.agent(second));
  const { requestId } = await byHand(w, "perf-reviewer", w.tool, {
    bot: undefined,
  });
  await f.rest(w.agent(requestId));
  const step = stepOf(await f.show(), requestId);
  assert.deepEqual(
    [step.findings, step.end, step.runId, step.botId],
    ["private", "finished", undefined, undefined],
  );
});

test("No text of GitHub or of an agent is in the results", async (t) => {
  const f = await judging(t);
  await ask(f.w, {
    ...verdictOf(f.w, question),
    findings: [{ ids: ["11", "12"], value: "bug" }],
  });
  const db = new DatabaseSync(f.w.dbPath);
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'result%'",
    )
    .all()
    .map(({ name }) => String(name));
  assert.equal(tables.length, 8);
  const text = JSON.stringify(
    tables.map((name) => db.prepare(`SELECT * FROM ${name}`).all()),
  );
  db.close();
  assert.doesNotMatch(text, /Read all of it|Be brief|Issue 1|Is this fine/);
});

test("Each final check counts, also the one of a workflow from before the update", async (t) => {
  const f = await start(t, { review: undefined, final: lead });
  const { w } = f;
  const request = await w.launch();
  w.write(request);
  w.openPull(request, mergeable);
  // Its conversation starts first.
  await f.observe();
  await f.observe();
  const asked = await f.show();
  assert.deepEqual(
    asked.checks.map((c) => [c.botId, c.answer, c.alone]),
    [[lead, undefined, undefined]],
  );
  await answer(w, back);
  await f.observe();
  w.pass(1);
  await w.restart(() => {
    w.sql("UPDATE resultSince SET at=?", new Date().toISOString());
    // The same in a project of another checkout.
    w.sql(
      `INSERT INTO workflowRuns SELECT ?1, json_set(record, '$.id', ?1, '$.projectId', ?2) FROM workflowRuns`,
      ...[uuid(70), uuid(71)],
    );
  });
  const { checks, steps } = await f.show();
  assert.deepEqual(steps, []);
  assert.deepEqual(
    checks.map((c) => [c.runId, c.answer, c.alone, c.sent]),
    [[request.requestId, "back", true, true]],
  );
});

test("Each agent of a workflow has its step, and what a final check sends back is a fix", async (t) => {
  const f = await start(t, { final: lead });
  const { w } = f;
  const reviewers = await f.opened();
  await f.rest(...reviewers.map((id) => w.agent(id)));
  assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
  await answer(w, back);
  await f.observe();
  const { steps } = await f.show();
  assert.deepEqual(
    new Set(steps.map((s) => s.step)),
    new Set(["code", "review", "final", "fix"]),
  );
  // The panel of a task has no list of the checks.
  const { body } = await w.get(
    `results?project=${w.project.id}&task=${encodeURIComponent("example/app#1")}`,
  );
  assert.deepEqual((body as Results).checks, []);
});

test("The answer to a blocked agent is no step of the workflow", async (t) => {
  const { w } = await looking(t);
  const { body } = await w.get("results?project=" + w.project.id);
  const steps = (body as Results).steps.map((s) => [s.use, s.step]);
  assert.ok(steps.some(([use]) => use === "block-checker"));
  for (const [use, step] of steps)
    assert.equal(step === undefined, use === "block-checker", use);
});

test("The approval of a design is no step of the workflow", async (t) => {
  const s = await approving(t);
  await s.reading();
  await s.answer(approval);
  await s.look();
  const { body } = await s.get("results?project=" + s.project.id);
  const steps = (body as Results).steps.map((s) => [s.use, s.step]);
  assert.ok(steps.some(([use]) => use === "design-checker"));
  assert.ok(!steps.some(([, step]) => step === "fix"), JSON.stringify(steps));
});

test("A pull request says that it has work from before the update", async (t) => {
  const f = await reviewing(t);
  const { w, first, second } = f;
  assert.equal((await f.show()).pulls[0].older, undefined);
  w.pass(5);
  await w.restart(() =>
    w.sql("UPDATE resultSince SET at=?", new Date().toISOString()),
  );
  w.pass(1);
  await f.rest(w.agent(first), w.agent(second));
  const { requestId } = await byHand(w, "review-fixer");
  await f.rest(w.agent(requestId));
  const { pulls, steps } = await f.show();
  assert.deepEqual(
    steps.map((s) => s.id),
    [requestId],
  );
  assert.deepEqual(
    pulls.map((p) => [p.number, p.older]),
    [[7, true]],
  );
});

test("The older work on a pull request can be known only from its workflow", async (t) => {
  const f = await start(t, { review: undefined });
  const { w } = f;
  const request = await w.launch();
  w.write(request);
  w.openPull(request, mergeable);
  await f.observe();
  await f.rest(w.agent(request.requestId));
  w.pass(5);
  await w.restart(() => {
    w.sql("UPDATE resultSince SET at=?", new Date().toISOString());
    // Another one never had a pull request.
    w.sql(
      `INSERT INTO workflowRuns SELECT ?1, json_remove(json_set(record, '$.id', ?1), '$.pull') FROM workflowRuns`,
      uuid(70),
    );
  });
  w.pass(1);
  const { requestId } = await byHand(w, "review-fixer");
  await f.rest(w.agent(requestId));
  const { pulls } = await f.show();
  assert.deepEqual(
    pulls.map((p) => [p.number, p.older]),
    [[7, true]],
  );
});
