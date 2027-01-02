import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { answer } from "../server.ts";

const post = async (path: string, value: unknown) =>
  (await answer(path, { method: "POST", body: JSON.stringify(value) })).status;
const star = (projectId: string, starred: boolean) =>
  post("/api/page/star", { projectId, starred });
const snapshot = async (): Promise<Snapshot> =>
  (await answer("/api/page/overview")).json();

test("the demo adds and removes a star, and a folder takes its own", async () => {
  assert.deepEqual((await snapshot()).starred, ["notes"]);
  assert.equal(await star("browser", true), 200);
  assert.equal(await star("tablets", true), 200);
  assert.equal(await star("missing", true), 404);
  assert.equal(await post("/api/page/star", { projectId: "browser" }), 400);
  const { projects, starred } = await snapshot();
  assert.deepEqual(starred?.toSorted(), ["browser", "notes", "tablets"]);
  const { sourceId } = projects!.find((p) => p.id === "browser")!;
  assert.equal(await post("/api/page/remove-project", { sourceId }), 200);
  assert.deepEqual((await snapshot()).starred, ["notes"]);
  assert.equal(await star("notes", false), 200);
  assert.deepEqual((await snapshot()).starred, []);
});
