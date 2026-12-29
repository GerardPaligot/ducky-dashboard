import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { localReport, sentReport } from "../shared/schema/reports.ts";
import { goalsText, principlesText } from "./compass.fixture.ts";
import { writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  answer,
  ask,
  checkers,
  mergeable,
  proof,
  reportOf,
  sendsReport,
  setMerger,
} from "./final.fixture.ts";
import { memory } from "./repositories.fixture.ts";
import { openLocal } from "./storage/local.ts";
import {
  automatic,
  lead,
  uuid,
  world,
  type World,
} from "./workflows.fixture.ts";

const measured = {
  ...{ goal: "Fast start", before: 840, after: 600, unit: "ms" },
  base: "b".repeat(40),
};

test("A number that nobody has needs a reason, and an old report has no goals", () => {
  const parse = (goal: object) =>
    sentReport.safeParse({
      ...reportOf("a".repeat(40)),
      ...{ principles: ["none"], goals: [{ ...measured, ...goal }] },
    });
  assert.equal(parse({}).success, true);
  assert.equal(parse({ after: null }).success, false);
  assert.equal(parse({ after: null, why: "No phone." }).success, true);
  assert.equal(parse({ goal: "a".repeat(61) }).success, false);
  const old = {
    ...{ id: uuid(1), runId: uuid(2), by: uuid(3), at: "2026-01-01T00:00:00Z" },
    ...{ use: "auto", commit: "a".repeat(40), state: "whole" },
  };
  const { success } = localReport.safeParse(old);
  assert.equal(localReport.safeParse({ ...old, goals: [] }).success, success);
});

const withFiles = (w: World) => {
  mkdirSync(join(w.github, "docs"), { recursive: true });
  writeFileSync(join(w.github, "docs/principles.md"), principlesText);
  writeFileSync(join(w.github, "docs/goals.md"), goalsText);
  memory.add(w.github, "docs/principles.md", "docs/goals.md");
  memory.commit(w.github, "Files");
  memory.fetch(w.root);
};

for (const fix of [undefined, uuid(3)])
  test(`Without a number, ${fix ? "the bot that fixes the findings" : "the author"} is asked once, and the next check reads both numbers`, async (t) => {
    const w = await world(t, {
      ...{ ...automatic, review: undefined, final: lead },
      ...(fix && { review: [uuid(2)], fix }),
    });
    withFiles(w);
    w.sql("INSERT INTO merges VALUES (?,?)", "example/app", "squash");
    await setMerger(w, "lead");
    const request = await w.launch();
    await w.observe();
    // The author has the files, and nothing in the approved prompt says so.
    assert.match(
      w.state.started[0].prompt,
      /git show '\w{40}:docs\/goals\.md'/,
    );
    assert.doesNotMatch(request.prompt, /goals\.md/);
    w.write(request);
    w.openPull(request, mergeable);
    await w.observe();
    if (fix) {
      w.end(w.agent(request.workflow!.review![0].requestId));
      w.pass(3);
      await w.observe();
    }
    assert.equal(checkers(w).length, 1, JSON.stringify((await w.run()).state));
    assert.match(checkers(w)[0].prompt, /Never say that a goal was reached/);
    const before = (await ask(w)).body;
    assert.ok(before.canAsk);
    await answer(w, {
      ...{ ...proof, reason: "No number (principle: Offline first)" },
      points: ["Run the command of the goal."],
    });
    await w.observe();
    const { prompt } = fix ? w.state.started.at(-1)! : w.state.sent.at(-1)!;
    assert.match(prompt, /Run the command of the goal/);
    const said = reportOf(w.state.pull!.headRefOid, {
      ...{ goals: [measured], principles: ["Offline first"] },
    });
    const leaky = {
      ...said,
      goals: [{ ...measured, after: null, why: "See /Users/sample/x" }],
    };
    assert.equal((await sendsReport(w, prompt, leaky)).status, 400);
    const sent = await sendsReport(w, prompt, said);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    w.end(w.agent(fix ? w.state.started.at(-1)!.requestId : request.requestId));
    w.pass(3);
    await w.observe();
    await w.observe();
    assert.equal(checkers(w).length, 2, JSON.stringify((await w.run()).state));
    const { report } = (await ask(w)).body.reports.at(-1);
    assert.deepEqual(report.goals, [measured]);
    assert.deepEqual(report.principles, ["Offline first"]);
    const { id } = await w.run();
    // The numbers stay when the texts go.
    const local = openLocal(w.dbPath);
    local.forget(id);
    const kept = local.reports(id).at(-1)!;
    local.close();
    assert.equal(kept.checked, undefined);
    assert.deepEqual(kept.goals, [measured]);
  });
