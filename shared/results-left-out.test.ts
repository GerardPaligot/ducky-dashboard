import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { leftOutIn } from "./results-left-out.ts";
import { type ResultFinding, type ResultStep } from "./schema/results.ts";

const now = Date.parse("2026-06-30T12:00:00.000Z");
const at = "2026-06-29T12:00:00.000Z";
const botId = "00000000-0000-4000-8000-000000000001";
const projectId = "00000000-0000-4000-8000-000000000002";

const step = (id: string, more: Partial<ResultStep> = {}): ResultStep => ({
  ...{ id, projectId, botId, use: "reviewer", readyAt: at, asked: 0 },
  waited: { place: 0, ci: 0, you: 0 },
  leftOut: true,
  ...more,
});

const finding = (
  stepId: string,
  more: Partial<ResultFinding> = {},
): ResultFinding => ({
  ...{ id: "f " + stepId, pull: 1, at, fate: "open", stepId },
  url: "https://github.com/example/app/pull/1",
  ...more,
});

const idsOf = (steps: ResultStep[], findings: ResultFinding[] = []) =>
  Object.entries(leftOutIn({ steps, findings }, { botId, now, projectId })).map(
    ([name, list]) => [name, list.map((s) => s.id)],
  );

test("A judged finding counts more than what its bot said", () => {
  const late = ["bug", "less", "judged", "none"].map((id) =>
    step(id, { startedAt: at }),
  );
  assert.deepEqual(
    idsOf(
      [step("never"), ...late],
      [
        finding("bug", { kind: "bug" }),
        finding("less", { kind: "bug", importance: "improvement" }),
        finding("judged", { kind: "improvement", importance: "bug" }),
      ],
    ),
    [
      ["left", ["never", "bug", "less", "judged", "none"]],
      ["late", ["bug", "less", "judged", "none"]],
      ["bugs", ["bug", "judged"]],
    ],
  );
});

test("A rule, another project, another bot and an earlier month do not count", () => {
  const other = "00000000-0000-4000-8000-000000000009";
  assert.deepEqual(
    idsOf([
      step("rule", { leftOut: undefined, end: "skipped" }),
      step("project", { projectId: other }),
      step("bot", { botId: other }),
      step("old", { readyAt: "2026-05-01T12:00:00.000Z" }),
    ]),
    [
      ["left", []],
      ["late", []],
      ["bugs", []],
    ],
  );
});
