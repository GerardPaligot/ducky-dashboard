import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { historyQuery } = await import("./history.ts");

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
