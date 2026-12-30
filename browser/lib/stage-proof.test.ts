import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type ProofCounts } from "../../shared/schema/proofs.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { imagesKey } from "../../shared/screenshots.ts";
import { project, run, task, workflow } from "../demo/data/alone.ts";
import { subjectOf } from "./stage-subject.ts";
import { stageOf } from "./stage.ts";
import { busyTasks } from "./work.ts";

// The proof of the success criteria and its images, on the screen of a task.

const at = "2026-01-02T12:00:00.000Z";
const pull = { number: 7, url: "https://github.com/example/tools/pull/7" };

function linesOf(run: ShownRun, more: Partial<Snapshot> = {}) {
  const view: Snapshot = {
    ...{ agents: [], prs: [], tasks: [task], projects: [project], errors: {} },
    workflows: { saved: [workflow], runs: [run] },
    ...more,
  };
  const from = { view, overview: view, project, pulls: [] };
  return stageOf(subjectOf({ task }, { ...from, busy: busyTasks(view) })).lines;
}

const lineOf = (proof?: ProofCounts, more: Partial<ShownRun> = {}) =>
  linesOf({ ...run, proof, ...more }).find((l) => l.id === "proof");

test("the line says how many criteria are proven, in the colour of the worst one", () => {
  const line = (proven: number, failed: number, unchecked: number) => {
    const { result, tone } = lineOf({ proven, failed, unchecked })!;
    return [result, tone];
  };
  assert.deepEqual(line(8, 0, 0), ["8 of 8 proven", undefined]);
  assert.deepEqual(line(7, 0, 1), ["7 of 8 proven · 1 not checked", "waiting"]);
  assert.deepEqual(line(5, 2, 1), [
    "5 of 8 proven · 2 do not work · 1 not checked",
    "failed",
  ]);
  assert.deepEqual(line(0, 0, 0), ["No proof yet", undefined]);
  // No bot ended.
  assert.equal(lineOf(), undefined);
});

test("the line is just before the reports, wherever the work is", () => {
  const reports: ShownRun["reports"] = [
    { id: run.id, use: "reviewer", state: "checked" },
  ];
  const proof = { proven: 1, failed: 0, unchecked: 0 };
  const states: ShownRun["state"][] = [
    { kind: "waiting", step: "code" },
    { kind: "waiting", step: "open" },
    { kind: "waiting", step: "review" },
    { kind: "waiting", step: "final" },
    { kind: "stopped", step: "final", at, reason: "Merged." },
  ];
  for (const state of states) {
    const ids: string[] = linesOf({ ...run, reports, proof, state }).map(
      (l) => l.id,
    );
    const place: number = ids.indexOf("proof");
    assert.ok(place >= 0, state.kind);
    assert.equal(ids[place + 1], "reports");
  }
});

test("the images of work without a pull request have their line, and so does a video", () => {
  const image = { src: "/a.png", width: 1, height: 1 };
  const group = (of: ShownRun) => ({
    ...{ url: imagesKey(of), commit: "a".repeat(40), outdated: false },
    ...{ takenAt: at, pairs: [] },
  });
  const video = {
    ...{ src: "/a.mp4", type: "video/mp4" as const, seconds: 2 },
    ...{ title: "List", from: run.id, commit: "a".repeat(40) },
  };
  const resultOf = (of: ShownRun, more: object) =>
    linesOf(of, { screenshots: [{ ...group(of), ...more }] }).find(
      (l) => l.id === "screens",
    )?.result;
  const pairs = [{ title: "List", size: "wide", after: image }];
  for (const of of [run, { ...run, pull }]) {
    assert.equal(resultOf(of, { pairs }), "1 image");
    assert.equal(resultOf(of, { pairs, video }), "1 image · 1 video");
    assert.equal(resultOf(of, { video }), "1 video");
    assert.equal(resultOf(of, {}), "No image");
  }
});
