import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { type History } from "../../shared/schema/history.ts";
import { type Snapshot } from "../../shared/schema/snapshot.ts";
import { type ShownRun } from "../../shared/schema/workflows.ts";

Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { historyQuery, withHistory } = await import("./history.ts");

const run = (id: string, more: Partial<ShownRun> = {}) =>
  ({ id, title: "Short", reports: undefined, ...more }) as ShownRun;

test("The history gives back what left the overview", () => {
  const overview = {
    ...{ agents: [], prs: [], tasks: [], errors: {} },
    workflows: {
      saved: [],
      runs: [run("over", { dismissed: true }), run("open")],
    },
    assignments: [{ requestId: "kept", instructions: undefined }],
  } as unknown as Snapshot;
  const found = {
    runs: [
      run("over", { dismissed: true, title: "Whole" }),
      run("open", { title: "Older", reports: [] }),
      run("gone"),
    ],
    designs: [{ id: "design" }],
    assignments: [{ requestId: "kept", instructions: "Do" }],
  } as unknown as History;
  const whole = withHistory(overview, found);
  assert.deepEqual(
    whole.workflows!.runs.map((r) => [r.id, r.title, !!r.reports]),
    // An open one only gets its reports.
    [
      ["over", "Whole", false],
      ["open", "Short", true],
      ["gone", "Short", false],
    ],
  );
  assert.deepEqual(whole.designs, found.designs);
  assert.deepEqual(whole.assignments, found.assignments);
  assert.equal(withHistory(overview), overview);
});

test("A later read that fails keeps what was read", async (t) => {
  const answer = { runs: [], designs: [], assignments: [] };
  let fail = false;
  t.mock.method(globalThis, "fetch", async () => {
    if (fail) throw Error("Away");
    return Response.json(answer);
  });
  const client = new QueryClient();
  const observer = new QueryObserver(client, historyQuery("task"));
  t.after(observer.subscribe(() => {}));
  t.after(() => client.clear());
  await observer.refetch();
  fail = true;
  const { data, isError } = await observer.refetch();
  assert.deepEqual([data, isError], [answer, true]);
});
