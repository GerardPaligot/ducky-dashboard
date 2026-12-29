import "../../testing/setup.ts";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type ApprovedLaunch } from "../../shared/schema/launch.ts";
import { garden, many } from "../compass.fixture.ts";
import { backUp, outgrown, releaseCopy } from "./backups.ts";
import { knowsLaunch, knowsUse } from "./format.ts";

test("The release before keeps its data until an agent looks for principles", async (t) => {
  const g = await garden(t);
  g.sql("PRAGMA user_version = 26");
  backUp(g.dbPath, releaseCopy("older"));
  g.decided(many(6));
  await g.sendCompass({
    ...{ type: "paths", projectId: g.projectId },
    ...{ principles: "a.md", goals: "b.md" },
  });
  // It ignores the new tables.
  assert.equal(outgrown(g.dbPath, "older"), false);
  assert.equal((await g.propose()).status, 200);
  assert.equal(outgrown(g.dbPath, "older"), true);
  const db = new DatabaseSync(g.dbPath, { readOnly: true });
  assert.equal(db.prepare("PRAGMA user_version").get()!.user_version, 27);
  db.close();
  // A restore leaves its launch out of the copy.
  for (const profile of [
    ...["compass-finder", "compass-writer", "compass-tester"],
  ] as const) {
    assert.equal(knowsUse(26, profile as never), false);
    const launch = { profile, prompt: "" } as unknown as ApprovedLaunch;
    assert.equal(knowsLaunch(26, launch), false);
    assert.equal(knowsLaunch(27, launch), true);
  }
});
