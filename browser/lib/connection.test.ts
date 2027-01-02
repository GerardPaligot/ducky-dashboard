import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";

Object.assign(globalThis, { location: { hostname: "127.0.0.1", search: "" } });
const { send, setChecking } = await import("./connection.ts");

test("Nothing starts or merges while the state is from before a restart", async (t) => {
  const posted: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string) => {
    posted.push(path);
    return Response.json({});
  });
  for (const part of ["overview", "project"] as const) {
    setChecking(part, true);
    for (const path of ["/api/page/launch", "/api/merge"])
      await assert.rejects(send(path, {}), /still checking what changed/);
    await send("pair", {});
    setChecking(part, false);
  }
  assert.deepEqual(posted, ["/api/page/pair", "/api/page/pair"]);
  await send("/api/merge", {});
});
