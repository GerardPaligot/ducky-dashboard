import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { type LocalReport } from "../../shared/schema/reports.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";
import { DuckyContext } from "../lib/ducky.ts";

// The page reads its address as soon as it loads.
Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { Reports } = await import("./Reports.tsx");

// The text of each title and row of one report, as somebody reads them.
function shown(told: Partial<LocalReport>) {
  const id = "11111111-1111-4111-8111-111111111111";
  const state = "checked" as const;
  const report = { id, state, checked: [], ...told } as unknown as LocalReport;
  report.commit = "a".repeat(40);
  const run = { id, reports: [{ id, state }] } as unknown as ShownRun;
  const client = new QueryClient();
  client.setQueryData(["task-reports", id, run.reports, undefined, undefined], {
    ...{ reviews: [], findings: [], reports: [report] },
  });
  const page = createElement(Reports, { run });
  const html = renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(DuckyContext, { value: { data: {} } as never }, page),
    ),
  );
  client.clear();
  return [
    ...html.matchAll(/<(h5|li|p)\b[^>]*>(.*?)(?=<(?:\/?(?:ul|li|p|h5))\b)/g),
  ]
    .map(([, , text]) => text.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|"))
    .filter((text) => text && !/Commit|Checked/.test(text));
}

test("A report shows what its bot followed, and the rules that it did not", () => {
  const rows = shown({
    followed: [
      { kind: "instructions", from: "project", name: "AGENTS.md" },
      { kind: "instructions", from: "computer", name: "CLAUDE.md" },
      { kind: "skill", from: "project", name: "start-plants" },
      { kind: "skill", from: "computer", name: "browser-check" },
    ],
    notFollowed: [{ rule: "Ask for a review", why: "Ducky forbids it." }],
  });
  assert.deepEqual(rows, [
    "Instructions and skills",
    "AGENTS.md|Instructions of the project|",
    "CLAUDE.md|Instructions of this computer|",
    "start-plants|Skill of the project|",
    "browser-check|Skill of this computer|",
    "Rules not followed",
    "Ask for a review|Ducky forbids it.|",
  ]);
});

test("A bot that followed nothing says so, and a report of before says nothing", () => {
  assert.deepEqual(shown({ followed: [], notFollowed: [] }), [
    "Instructions and skills",
    "It found no instructions and no skill.",
  ]);
  assert.deepEqual(shown({}), []);
});
