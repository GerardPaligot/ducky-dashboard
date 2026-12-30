import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { folder } from "../../testing/folder.ts";
import { openOutside } from "./outside.ts";

test("The last confirmed text of a task is there after a restart", () => {
  const path = join(folder("outside"), "test.sqlite");
  const text = {
    ...{ taskId: "example/app#4", title: "Map", body: "", author: "eve" },
    ...{ digest: "one", confirmedAt: "2026-02-01T00:00:00.000Z" },
  };
  const other = { ...text, taskId: "example/app#5" };
  const first = openOutside(path);
  assert.equal(first.get(text.taskId), undefined);
  first.save(text);
  first.save(other);
  const next = { ...text, digest: "two", editedAt: "2026", body: "<!-- a -->" };
  first.save(next);
  first.close();
  const again = openOutside(path);
  assert.deepEqual(again.get(text.taskId), next);
  assert.deepEqual(again.list(), [next, other]);
  again.close();
});
