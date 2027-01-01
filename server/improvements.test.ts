import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { findingMark } from "../shared/marker.ts";
import { asBefore, detailsToUpdate } from "../shared/project-first.ts";
import { findingId } from "../shared/schema/local.ts";
import { type Workflow } from "../shared/schema/workflows.ts";
import {
  answer,
  ask,
  checkers,
  merge,
  mergeable,
  pushes,
  reportOf,
  sendsReport,
  setMerger,
} from "./final.fixture.ts";
import { proof, setPlace } from "./local.fixture.ts";
import { backUp, restore } from "./storage/backups.ts";
import { exceptDocumentation } from "../shared/rules.ts";
import {
  automatic,
  lead,
  thread,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const at = "2026-01-02T00:00:00.000Z";

// A pull request under review, whose project corrects only bugs and missing tests.
async function reviewing(
  t: TestContext,
  settings: Partial<Workflow> = {},
  corrects?: "bugs",
  // This bot reviews only code, and the change has only documentation.
  skipped?: string,
) {
  const w = await world(t, { ...automatic, ...settings });
  w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
  await setPlace(w, { in: "github", corrects });
  await setMerger(w, "you");
  if (skipped) {
    const rule = { files: exceptDocumentation };
    const more = { sourceId: w.root, botId: skipped, rule };
    await w.post("workflows", { type: "rule", ...more });
    w.state.files = [{ path: "docs/guide.md", status: "changed", lines: 12 }];
  }
  const request = await w.reviewing(mergeable, skipped ? 1 : 0);
  const [{ requestId: launch }] = request.workflow!.review!;
  const id = request.requestId;
  let next = 0;
  // An improvement in the text of the review, with this number in its mark.
  const improvement = (number: number, from = launch) => ({
    ...{ id: `90.${++next}`, review: 90, launch: from, number },
    at: new Date().toISOString(),
    ...{ kind: "improvement" as const, commit: w.state.pull!.headRefOid! },
  });
  return Object.assign(w, {
    ...{ id, launch, request, improvement, author: w.agent(id) },
    key: (number: number, from = launch) => `${from}.${number}`,
    // The reviewer posts this, and ends.
    async reviewed(
      texts: NonNullable<typeof w.state.texts> = [],
      threads: typeof w.state.threads = [],
      place = 0,
    ) {
      w.state.texts = [...w.state.texts, ...texts];
      w.state.threads = threads;
      w.state.inText = w.state.texts.flatMap((x) => x.commit ?? []);
      w.pull({ unresolved: threads.filter((x) => !x.resolved).length });
      w.end(w.agent(request.workflow!.review![place].requestId));
      w.pass(3);
      await w.observe();
    },
    improve: (...findings: string[]) =>
      w.post("workflows", { type: "improve", id, findings }),
    result: async () => (await w.run()).result,
  });
}

const onlyBugs = (
  t: TestContext,
  settings?: Partial<Workflow>,
  skipped?: string,
) => reviewing(t, settings, "bugs", skipped);

const bugThread = (launch: string, more = {}) =>
  thread(11, { at, launch, number: 1, kind: "bug", ...more });

test("An improvement in the text of a review holds nothing back", async (t) => {
  const w = await onlyBugs(t);
  const { length } = w.state.sent;
  await w.reviewed([w.improvement(1), w.improvement(2)]);
  assert.equal(await w.at(), "ready", JSON.stringify(await w.run()));
  assert.equal(w.state.sent.length, length);
  const result = await w.result();
  // Ducky takes these IDs back, also without a report of the reviewer.
  assert.deepEqual(result!.toRead, [w.key(1), w.key(2)]);
  assert.ok(result!.toRead!.every((id) => findingId.safeParse(id).success));
  assert.equal(result!.open, 0);
  assert.equal(result!.note, undefined);
});

test("With every finding corrected, a finding in the text gives the note of today", async (t) => {
  const w = await reviewing(t);
  await w.reviewed([w.improvement(1)]);
  assert.match((await w.result())!.note!, /A review has findings in its text/);
  assert.equal((await w.result())!.toRead, undefined);
});

test("An old mark in the text gives the note of today", async (t) => {
  const w = await onlyBugs(t);
  const { kind: _, number: __, ...old } = w.improvement(1);
  await w.reviewed([old, w.improvement(2)]);
  const result = await w.result();
  assert.match(result!.note!, /A review has findings in its text/);
  assert.deepEqual(result!.toRead, [w.key(2)]);
});

test("An open bug and an open secret go to the author, and hold the work", async (t) => {
  // A secret keeps its thread open, and has the kind of a bug.
  const w = await onlyBugs(t);
  await w.reviewed([w.improvement(2)], [bugThread(w.launch)]);
  assert.equal(await w.at(), "waiting fix");
  w.state.threads = [
    bugThread(w.launch, { resolved: true, answered: true, fix: "c".repeat(9) }),
  ];
  w.pull({ unresolved: 0 });
  w.end(w.author);
  w.pass(3);
  await w.observe();
  await w.observe();
  assert.equal(await w.at(), "ready", JSON.stringify((await w.run()).state));
  const result = await w.result();
  assert.deepEqual(result!.fixedKinds, { bug: 1, test: 0, improvement: 0 });
  assert.deepEqual(result!.toRead, [w.key(2)]);
});

test("The click sends an improvement once, with its mark and the words of its report", async (t) => {
  const w = await onlyBugs(t);
  const { prompt } = w.state.started.find((s) => s.requestId === w.launch)!;
  const sent = await sendsReport(
    ...([w, prompt] as const),
    reportOf(w.state.pull!.headRefOid, {
      findings: [
        { number: 1, kind: "improvement", about: "The name is long." },
        { number: 3, kind: "bug", about: "The list is empty.", proof },
      ],
    }),
  );
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  await w.reviewed([w.improvement(1), w.improvement(2)]);
  const { length } = w.state.sent;
  const both = await Promise.all([
    w.improve(w.key(1), w.key(2)),
    w.improve(w.key(1), w.key(2)),
  ]);
  assert.deepEqual(both.map((b) => b.status).sort(), [200, 409]);
  // A crash after the click starts one agent only.
  await w.restart();
  await Promise.all([w.observe(), w.observe()]);
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  assert.equal(w.state.sent.length, length + 1);
  const message = w.state.sent.at(-1)!;
  assert.equal(message.id, w.author);
  assert.ok(message.prompt.includes(findingMark(w.launch, 1, "improvement")));
  assert.ok(message.prompt.includes(findingMark(w.launch, 2, "improvement")));
  assert.match(message.prompt, /> The name is long\./);
  // Only the page has the proof and the words of the others.
  assert.doesNotMatch(message.prompt, /The list is empty/);
  // An agent that changes nothing leads back to ready.
  w.end(w.author);
  w.pass(3);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(await w.at(), "ready", JSON.stringify((await w.run()).state));
  assert.equal((await w.run()).improved!.at(-1)!.done, true);
  assert.equal((await w.result())!.toRead, undefined);
  assert.equal(w.state.sent.length, length + 1);
});

for (const [when, change, has] of [
  ["before", asBefore, false],
  ["today", (now: string) => now, true],
] as const)
  test(`Improvements keep the permission of a correction that was approved ${when}`, async (t) => {
    const w = await onlyBugs(t);
    w.sql(
      "UPDATE workflowRuns SET record=json_set(record,'$.next.fix.prompt',?)",
      change(w.request.workflow!.fix!.prompt),
    );
    await w.restart();
    await w.reviewed([w.improvement(1)]);
    assert.equal((await w.improve(w.key(1))).status, 200);
    await w.observe();
    const { prompt } = w.state.sent.at(-1)!;
    assert.ok(prompt.includes(findingMark(w.launch, 1, "improvement")));
    assert.equal(prompt.includes(detailsToUpdate), has);
  });

test("A bot that corrects the findings also gets the improvements", async (t) => {
  const w = await onlyBugs(t, { fix: uuid(3) });
  await w.reviewed([w.improvement(1)]);
  const { length } = w.state.started;
  assert.equal((await w.improve(w.key(1))).status, 200);
  await w.observe();
  assert.equal(w.state.started.length, length + 1);
  const { prompt, requestId } = w.state.started.at(-1)!;
  assert.ok(prompt.includes(findingMark(w.launch, 1, "improvement")));
  const { assignments } = await w.read();
  const record = assignments!.find((a) => a.requestId === requestId)!;
  assert.equal(record.botId, uuid(3));
});

test("Nothing merges while the correction waits or runs, and another final check follows", async (t) => {
  const w = await onlyBugs(t, { final: lead });
  await w.reviewed([w.improvement(1), w.improvement(2)]);
  await w.observe();
  assert.equal(checkers(w).length, 1, JSON.stringify(await w.run()));
  const { body } = await ask(w);
  assert.ok(body.how.rules.some((r: string) => /`onlyToRead` is an/.test(r)));
  assert.deepEqual(
    body.findings.map((f: { kind: string; onlyToRead: boolean }) => [
      ...[f.kind, f.onlyToRead],
    ]),
    [
      ["improvement", true],
      ["improvement", true],
    ],
  );
  await answer(w, merge);
  await w.observe();
  assert.equal(await w.at(), "ready");
  assert.equal((await w.improve(w.key(1))).status, 200);
  // From now on, Ducky merges what the final check accepts.
  await setMerger(w, "lead");
  // The author still works on something else, so the correction waits.
  w.set(w.author, { status: "running" });
  await w.observe();
  assert.equal(await w.at(), "waiting fix");
  assert.equal(w.state.merges.length, 0);
  w.end(w.author);
  w.pass(3);
  const { length } = w.state.sent;
  await w.observe();
  assert.equal(w.state.sent.length, length + 1);
  await w.observe();
  assert.equal(w.state.merges.length, 0);
  pushes(w);
  w.end(w.author);
  w.pass(3);
  for (const _ of [1, 2, 3]) await w.observe();
  assert.equal(checkers(w).length, 2, JSON.stringify(await w.run()));
  const second = await ask(w);
  assert.deepEqual(
    second.body.findings.map((f: { onlyToRead?: boolean }) => !!f.onlyToRead),
    [false, true],
  );
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
});

test("Ducky refuses a click that it cannot follow, with one sentence", async (t) => {
  const w = await onlyBugs(t, { review: [uuid(2), uuid(5)] });
  // The review still runs.
  const refused = async (status: number, ...findings: string[]) => {
    const { body, ...answer } = await w.improve(...findings);
    assert.equal(answer.status, status, JSON.stringify(body));
    assert.equal(typeof body.error, "string");
  };
  await refused(409, w.key(1));
  await w.reviewed([w.improvement(1)], []);
  await refused(409, w.key(1));
  await w.reviewed([], [], 1);
  assert.equal(await w.at(), "ready", JSON.stringify(await w.run()));
  await refused(409, w.key(7));
  await refused(400, "90.1");
  await refused(400, w.key(1), w.key(1));
  assert.equal((await w.improve(w.key(1))).status, 200);
  await refused(409, w.key(1));
  await w.post("workflows", { type: "stop", id: w.id });
  await refused(409, w.key(1));
});

test("Without somebody who corrects, no improvement can be sent on GitHub", async (t) => {
  const w = await onlyBugs(t, { fix: undefined });
  await w.reviewed([w.improvement(1)]);
  const { body, status } = await w.improve(w.key(1));
  assert.equal(status, 409);
  assert.match(body.error, /Nobody corrects the findings/);
});

test("A click during the merge waits for it, and sends nothing", async (t) => {
  const w = await onlyBugs(t, { final: lead });
  await w.reviewed([w.improvement(1)]);
  await setMerger(w, "lead");
  await w.observe();
  let click: ReturnType<typeof w.improve> | undefined;
  w.state.readingFiles = async () => {
    click ??= w.improve(w.key(1));
  };
  await answer(w, merge);
  await w.observe();
  assert.equal(w.state.merges.length, 1);
  assert.equal((await click!).status, 409);
});

test("After the merge, nothing can be sent", async (t) => {
  const w = await onlyBugs(t);
  await w.reviewed([w.improvement(1)]);
  Object.assign(w.state, { pullState: "MERGED", mergedAt: at, closedAt: at });
  for (const _ of [1, 2]) await w.observe();
  const { status } = await w.improve(w.key(1));
  assert.equal(status, 409);
  await w.observe();
  assert.equal((await w.run())?.improved, undefined);
});

test("A reviewer that starts later adds its improvements", async (t) => {
  const w = await onlyBugs(t, { review: [uuid(2), uuid(5)] });
  const second = (await w.run()).steps.filter((s) => s.id === "review")[1]
    .requestId!;
  await w.reviewed([w.improvement(1)]);
  await w.reviewed([w.improvement(1, second)], [], 1);
  assert.deepEqual((await w.result())!.toRead, [w.key(1), w.key(1, second)]);
});

test("The mark of a reviewer that the workflow does not know is not to read", async (t) => {
  const w = await onlyBugs(t);
  await w.reviewed([w.improvement(1, uuid(88))]);
  const result = await w.result();
  assert.equal(result!.toRead, undefined);
  assert.match(result!.note!, /in its text/);
});

const resume = (w: { id: string; post: World["post"] }) =>
  w.post("workflows", { type: "resume", id: w.id });

test("After a correction that failed, Resume gives the improvements back", async (t) => {
  const w = await onlyBugs(t);
  await w.reviewed([w.improvement(1), w.improvement(2)]);
  const { length } = w.state.sent;
  assert.equal((await w.improve(w.key(1))).status, 200);
  await w.observe();
  w.end(w.author, { status: "failed" });
  await w.observe();
  assert.match((await w.at())!, /^stopped fix/);
  // Only the owner starts it again.
  await w.observe();
  assert.match((await w.at())!, /^stopped fix/);
  assert.equal((await resume(w)).status, 200);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(await w.at(), "ready", JSON.stringify(await w.run()));
  const result = await w.result();
  assert.deepEqual(result!.toRead, [w.key(1), w.key(2)]);
  assert.deepEqual([result!.fixed, result!.fixedKinds], [undefined, undefined]);
  assert.equal(w.state.sent.length, length + 1);
  // The owner can send them again, when the agent works again.
  w.end(w.author);
  w.pass(3);
  assert.equal((await w.improve(w.key(1), w.key(2))).status, 200);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(w.state.sent.length, length + 2);
  assert.equal(await w.at(), "waiting fix");
});

test("After a correction that could not start, Resume gives the improvements back", async (t) => {
  const w = await onlyBugs(t);
  await w.reviewed([w.improvement(1)]);
  const { length } = w.state.sent;
  assert.equal((await w.improve(w.key(1))).status, 200);
  w.state.agents = w.state.agents.filter((a) => a.id !== w.author);
  for (const _ of [1, 2]) await w.observe();
  assert.match((await w.at())!, /^stopped fix/, JSON.stringify(await w.run()));
  assert.equal((await resume(w)).status, 200);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(await w.at(), "ready", JSON.stringify(await w.run()));
  assert.deepEqual((await w.result())!.toRead, [w.key(1)]);
  assert.equal(w.state.sent.length, length);
});

test("A correction that started after the copy of an update that failed starts once", async (t) => {
  const w = await onlyBugs(t);
  await w.reviewed([w.improvement(1)]);
  const { length } = w.state.sent;
  w.set(w.author, { status: "running" });
  assert.equal((await w.improve(w.key(1))).status, 200);
  const copy = "copy.sqlite";
  await w.restart(() => backUp(w.dbPath, copy));
  w.end(w.author);
  w.pass(3);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(w.state.sent.length, length + 1);
  await w.restart(() => restore(w.dbPath, copy, { tried: true }));
  w.end(w.author);
  w.pass(3);
  for (const _ of [1, 2, 3]) await w.observe();
  assert.equal(await w.at(), "ready", JSON.stringify(await w.run()));
  assert.equal(w.state.sent.length, length + 1);
});

test("The bug of a skipped reviewer that starts after an improvement goes to the author", async (t) => {
  const w = await onlyBugs(t, { review: [uuid(2), uuid(5)] }, uuid(5));
  await w.reviewed([w.improvement(1), w.improvement(2)]);
  assert.equal(await w.at(), "ready", JSON.stringify(await w.run()));
  assert.equal((await w.improve(w.key(1))).status, 200);
  // One correction at a time.
  assert.equal((await w.improve(w.key(2))).status, 409);
  await w.observe();
  w.end(w.author);
  w.pass(3);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(await w.at(), "ready");
  const { length } = w.state.sent;
  const late = w.request.workflow!.review![1].requestId;
  const again = { type: "review", id: w.id, requestId: late };
  assert.equal((await w.post("workflows", again)).status, 200);
  assert.equal((await w.improve(w.key(2))).status, 409);
  await w.observe();
  await w.reviewed([], [bugThread(late)], 1);
  await w.observe();
  assert.equal(await w.at(), "waiting fix", JSON.stringify(await w.run()));
  assert.equal(w.state.sent.length, length + 1);
  assert.equal(w.state.sent.at(-1)!.id, w.author);
  // The end of the improvement says nothing about this fix, which is not over.
  w.state.agents = w.state.agents.filter((a) => a.id !== w.author);
  w.pass(30);
  for (const _ of [1, 2]) await w.observe();
  assert.equal(await w.at(), "stopped fix", JSON.stringify(await w.run()));
});
