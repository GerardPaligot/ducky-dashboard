import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { type BranchName } from "../../shared/schema/branches.ts";
import { folder } from "../../testing/folder.ts";
import { chosen, keyOf, opening } from "../branches.fixture.ts";
import { uuid } from "../workflows.fixture.ts";
import { backUp, restore } from "./backups.ts";
import { openBranches } from "./branches.ts";
import { openStores } from "./index.ts";

const record = (more: Partial<BranchName> = {}): BranchName => ({
  ...{ launch: uuid(1), sourceId: "/app", repository: "example/app" },
  ...{ local: "ducky/" + uuid(1), refused: [], pulls: [] },
  at: new Date().toISOString(),
  ...more,
});

test("The two names of a branch and its key are there after a restart", () => {
  const path = join(folder("names"), "db.sqlite");
  const first = openBranches(path);
  first.save(record({ remote: chosen }));
  first.bind(uuid(1), 7);
  first.bind(uuid(1), 7);
  // Nothing knows this launch.
  first.bind(uuid(2), 8);
  first.saveKey(uuid(1), "old", false);
  first.saveKey(uuid(1), "new", true);
  first.close();
  const again = openBranches(path);
  assert.deepEqual(
    again.list().map(({ at: _, ...known }) => known),
    [(({ at: _, ...known }) => known)(record({ remote: chosen, pulls: [7] }))],
  );
  assert.deepEqual(again.ownerOf("new"), { launch: uuid(1), late: true });
  assert.equal(again.ownerOf("old"), undefined);
  again.close();
});

test("A restore keeps a name that was given since the copy, and its key", async (t) => {
  const { ask, follows, prompt, push, record, w } = await opening(t);
  backUp(w.dbPath, "copy.sqlite");
  await ask();
  push();
  await w.restart(() => restore(w.dbPath, "copy.sqlite"));
  assert.equal(record()!.remote, chosen);
  assert.equal(await follows(), chosen);
  assert.ok(keyOf(prompt));
  assert.equal((await ask("fix/alex/other")).body.push, chosen);
});

test("A restore takes a name back that was taken back since, and leaves other projects", async (t) => {
  const { ask, record: known, request, w } = await opening(t);
  await ask();
  backUp(w.dbPath, "copy.sqlite");
  const stores = openStores(w.dbPath);
  stores.branches.save({ ...known()!, remote: undefined, usual: true });
  stores.branches.save(record({ launch: uuid(2), sourceId: "/gone" }));
  stores.close();
  await w.restart(() => restore(w.dbPath, "copy.sqlite"));
  const after = openStores(w.dbPath);
  t.after(() => after.close());
  assert.deepEqual(
    after.branches.list().map((b) => [b.launch, b.remote, b.usual]),
    [[request.requestId, undefined, true]],
  );
});
