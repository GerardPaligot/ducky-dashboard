import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { z } from "zod";
import { folder } from "../../testing/folder.ts";
import { openChecks } from "./checks.ts";
import { formatOf, ownerFirst } from "./format.ts";

const [songs, films] = ["/songs", "/films"];

function open() {
  const path = join(folder("checks"), "ducky.db");
  const checks = openChecks(path);
  const db = new DatabaseSync(path);
  return {
    checks,
    format: () => formatOf(db),
    records: (table: string) =>
      db
        .prepare(`SELECT record FROM ${table} ORDER BY rowid`)
        .all()
        .map((row) => JSON.parse(String(row.record)) as unknown),
  };
}

test("The owner first is stored so that an older release leaves it to the owner", () => {
  const { checks, format, records } = open();
  checks.setAnswerer(songs, "later");
  checks.setAnswerer(films, "lead");
  assert.deepEqual(checks.answering(), [
    { sourceId: songs, by: "later" },
    { sourceId: films, by: "lead" },
  ]);
  assert.deepEqual(records("answering"), [
    { sourceId: songs, by: "you", then: "lead" },
    { sourceId: films, by: "lead" },
  ]);
  // What the release before this one reads.
  const older = z.object({
    sourceId: z.string(),
    by: z.enum(["you", "lead"]),
    first: z.literal(true).optional(),
  });
  assert.deepEqual(older.parse(records("answering")[0]), {
    ...{ sourceId: songs, by: "you" },
  });
  assert.equal(format(), 0);
});

test("Only this choice for the designs needs the copy of an older release", () => {
  const { checks, format, records } = open();
  checks.setApprover({ sourceId: songs, by: "lead" });
  checks.setApprover({ sourceId: films, by: "you" });
  assert.equal(format(), 0);
  checks.setApprover({ sourceId: songs, by: "later" });
  assert.equal(format(), ownerFirst);
  assert.deepEqual(checks.approving(), [
    { sourceId: films, by: "you" },
    { sourceId: songs, by: "later" },
  ]);
  // That release refuses the field, and would then read no choice at all.
  const older = z.strictObject({
    sourceId: z.string(),
    by: z.enum(["you", "lead"]),
  });
  const [film, song] = records("approving");
  assert.ok(older.safeParse(film).success);
  assert.ok(!older.safeParse(song).success);
});
