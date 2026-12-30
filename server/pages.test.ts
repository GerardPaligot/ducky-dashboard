import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { folder } from "../testing/folder.ts";
import { createContext } from "./context.ts";
import { openStores } from "./storage/index.ts";
import { fakeServices } from "./services.fixture.ts";

function ducky(t: TestContext, dbPath: string) {
  const context = createContext({ ...fakeServices, dbPath, shared: true });
  let open = true;
  const close = () => {
    if (open) context.close();
    open = false;
  };
  t.after(close);
  return { ...context, stop: close };
}

test("The first page after a restart is the last one, marked", async (t) => {
  const dbPath = join(folder("pages"), "db.sqlite");
  const first = ducky(t, dbPath);
  const before = await first.overview.show();
  assert.equal(before.checking, undefined);
  first.stop();

  const file = new DatabaseSync(dbPath.replace(".sqlite", "-pages.sqlite"));
  const rows = file.prepare("SELECT key, text FROM pages").all();
  file.close();
  assert.deepEqual(
    rows.map(({ key }) => key),
    ["overview"],
  );
  assert.ok(!String(rows[0].text).includes(first.csrf));
  assert.ok(!("csrf" in JSON.parse(String(rows[0].text))));

  const again = ducky(t, dbPath);
  const saved = await again.overview.show();
  assert.deepEqual([saved.checking, saved.running], [true, true]);
  assert.equal(saved.json(), rows[0].text);
  // A decision waits for what is read now.
  assert.notEqual((await again.overview.recentShown()).value, saved.value);
  assert.equal((await again.overview.show()).checking, undefined);
});

test("A saved page that no longer fits counts as none", async (t) => {
  const dbPath = join(folder("pages"), "db.sqlite");
  const first = ducky(t, dbPath);
  await first.overview.show();
  first.stop();
  const file = new DatabaseSync(dbPath.replace(".sqlite", "-pages.sqlite"));
  file.exec("UPDATE pages SET text='{}'");
  file.close();
  assert.equal((await ducky(t, dbPath).overview.show()).checking, undefined);
});

test("The stores close the file of the pages", (t) => {
  const stores = openStores(join(folder("pages"), "db.sqlite"));
  stores.close();
  assert.throws(() => stores.pages.get("overview"), /not open/);
});
