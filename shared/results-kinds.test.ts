import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { resultsOf } from "./results.ts";
import { toCsv } from "./results-csv.ts";
import {
  results,
  type ResultFinding,
  type Results,
  type ResultStep,
} from "./schema/results.ts";

const first = "00000000-0000-4000-8000-000000000001";
const at = "2026-06-29T12:00:00.000Z";
const now = Date.parse("2026-06-30T12:00:00.000Z");

const step: ResultStep = {
  ...{ id: "one", projectId: first, use: "reviewer", botId: first, pull: 1 },
  ...{ startedAt: at, endedAt: at, end: "finished", findings: "known" },
  ...{ waited: { place: 0, ci: 0, you: 0 }, asked: 0 },
};

const finding = (id: string, more: Partial<ResultFinding>): ResultFinding => ({
  ...{ id, pull: 1, url: "https://github.com/example/app/pull/1#" + id },
  ...{ stepId: "one", at, fate: "open", ...more },
});

const of = (...findings: ResultFinding[]): Results =>
  results.parse({
    ...{ since: "2026-01-01T00:00:00.000Z", repository: "example/app" },
    ...{ steps: [step], findings, pulls: [], works: [], checks: [] },
    causes: [],
    workCauses: [],
  });

test("A kind that the judgment does not share counts once, and an old finding never", () => {
  const own = resultsOf(
    of(
      finding("1", { kind: "bug", importance: "improvement" }),
      finding("2", { kind: "bug", importance: "bug" }),
      finding("3", { kind: "improvement", importance: "bug" }),
      finding("4", { kind: "bug" }),
      finding("5", { importance: "none" }),
      finding("6", { importance: "bug" }),
    ),
    first,
    { now },
  );
  assert.deepEqual(
    [own.saidBug, own.missedBug].map((list) => list.map((f) => f.id)),
    [["1"], ["3"]],
  );
});

test("An improvement that nobody asked for is not left open", () => {
  const { fates } = resultsOf(
    of(finding("1", { kind: "improvement", unasked: true }), finding("2", {})),
    first,
    { now },
  );
  assert.deepEqual(
    [fates.open, fates.unasked].map((list) => list.map((f) => f.id)),
    [["2"], ["1"]],
  );
});

test("The part is the last column of the export, after the kind", () => {
  const [head, , row, older] = toCsv(
    of(
      finding("1", { kind: "improvement", part: "simplicity" }),
      finding("2", { kind: "bug" }),
    ),
    () => "",
  ).split("\r\n");
  assert.match(head, /,caused_by,kind,part$/);
  assert.match(row, /^finding,1,.*,improvement,simplicity$/);
  assert.match(older, /^finding,2,.*,bug,$/);
});
