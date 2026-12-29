import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  type ShownRun,
  type WorkflowRequest,
} from "../../shared/schema/workflows.ts";
import { runLabel, uncorrected } from "../../shared/workflows-words.ts";
import { runs as songs } from "../demo/data/reviews.ts";
import { workflows } from "../demo/data/workflows.ts";
import { commentsLine } from "./stage-line-comments.ts";
import { type Subject } from "./stage-subject.ts";
import { withWorkflow } from "./work.ts";

// The demo has one task of each kind with a corrected bug, a missing test and three
// improvements to read.
const here = songs.find((r) => r.local?.toRead)!;
const onPull = workflows.runs.find((r) => r.result?.toRead)!;
const all =
  "1 bug corrected · 1 missing test corrected · 3 improvements to read";

const lineOf = (run: ShownRun) =>
  commentsLine({ run, prs: [] } as unknown as Subject);

const act = (run: ShownRun, findings: string[]) => {
  const request: WorkflowRequest = { type: "improve", id: run.id, findings };
  return withWorkflow({ saved: [], runs: [run] }, request).runs[0]!;
};

test("the line of the comments counts what was corrected and what is to read", () => {
  // Nobody has to act, so it has no tone.
  for (const run of [here, onPull])
    assert.deepEqual(lineOf(run), { result: all, tone: undefined });
});

test("findings from before the kinds keep their words", () => {
  const { fixedBugs, fixedTests, fixedImprovements, toRead, ...counts } =
    here.local!;
  const none = { fixedBugs: 0, fixedTests: 0, fixedImprovements: 0, toRead: 0 };
  assert.deepEqual(
    lineOf({ ...here, local: { ...counts, ...none, open: 1 } }),
    { result: "5 findings · 1 without an answer", tone: "waiting" },
  );
});

test("a click shows at once what goes to the author, and ends nothing", () => {
  const local = act(here, ["a", "b"]);
  assert.deepEqual([local.local!.toRead, local.local!.open], [1, 2]);
  assert.equal(local.dismissed, undefined);
  const [first] = onPull.result!.toRead!;
  const sent = act(onPull, [first!]);
  assert.equal(sent.dismissed, undefined);
  assert.equal(sent.state.kind, "waiting");
  assert.match(lineOf(sent)!.result, /2 improvements to read/);
});

test("a review with only improvements says that there is nothing to correct", () => {
  const nothing: ShownRun = {
    ...onPull,
    result: { open: 0, toRead: onPull.result!.toRead },
    state: { kind: "ready", at: onPull.createdAt, open: 0 },
  };
  assert.deepEqual(uncorrected(nothing), {
    ...{ label: "Nothing to correct", detail: "3 improvements to read" },
  });
  assert.equal(
    runLabel(nothing).detail,
    "No finding is open. 3 improvements to read.",
  );
  // Something was corrected, or there is nothing to read.
  assert.equal(uncorrected(onPull), undefined);
  assert.equal(uncorrected({ ...nothing, result: { open: 0 } }), undefined);
});

test("in Ducky, only improvements leave nothing to correct before the pull request", () => {
  const local = { ...here.local!, sends: [], open: 0 };
  const waiting: ShownRun = {
    ...here,
    ...{ local, result: undefined },
    state: { kind: "waiting", step: "open" },
  };
  assert.equal(uncorrected(waiting)?.label, "Nothing to correct");
  // Somebody still has to answer, or did.
  const open = { ...waiting, local: { ...local, open: 1 } };
  assert.equal(uncorrected(open), undefined);
  assert.equal(uncorrected({ ...here, state: waiting.state }), undefined);
});
