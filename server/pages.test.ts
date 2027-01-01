import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { folder } from "../testing/folder.ts";
import { type PR } from "../shared/schema/pulls.ts";
import { type Services } from "./services.ts";
import { createContext } from "./context.ts";
import { openStores } from "./storage/index.ts";
import { linkProject } from "./whole-page.fixture.ts";
import { fakeServices } from "./services.fixture.ts";

function ducky(t: TestContext, dbPath: string, more: Partial<Services> = {}) {
  const context = createContext({
    ...{ ...fakeServices, ...more },
    ...{ dbPath, shared: true },
  });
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
  const before = await first.work.show();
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
  const saved = await again.work.show();
  assert.deepEqual([saved.checking, saved.running], [true, true]);
  assert.equal(saved.json(), rows[0].text);
  // A decision waits for what is read now.
  assert.notEqual((await again.work.recentShown()).value, saved.value);
  assert.equal((await again.work.show()).checking, undefined);
});

test("A failed source does not empty the saved page", async (t) => {
  const dbPath = join(folder("pages"), "db.sqlite");
  const pull: PR = {
    ...{ number: 4, title: "Change", branch: "topic", baseRefName: "main" },
    ...{ url: "https://github.com/example/app/pull/4" },
    ...{ isCrossRepository: false, review: "unknown", draft: false },
  };
  const id = linkProject(dbPath);
  // One refresh of a Ducky that started just now, and what it left on disk.
  const after = async (prs: PR[], errors: Record<string, string> = {}) => {
    const read = async () => ({ tasks: [], prs, errors });
    const started = ducky(t, dbPath, {
      ...{ readSources: read, readProjectSources: read },
    });
    await started.projectView(id).next();
    started.stop();
    const next = ducky(t, dbPath);
    const saved = await next.projectView(id).show();
    assert.equal(saved.checking, true);
    next.stop();
    assert.ok("prs" in saved.value);
    return saved.value.prs.length;
  };
  assert.equal(await after([pull]), 1);
  assert.equal(await after([], { github: "GitHub failed." }), 1);
  // What the source says without a failure is right, also when it is nothing.
  assert.equal(await after([]), 0);
});

test("A saved page that no longer fits counts as none", async (t) => {
  const dbPath = join(folder("pages"), "db.sqlite");
  const first = ducky(t, dbPath);
  await first.work.show();
  first.stop();
  const file = new DatabaseSync(dbPath.replace(".sqlite", "-pages.sqlite"));
  file.exec("UPDATE pages SET text='{}'");
  file.close();
  assert.equal((await ducky(t, dbPath).work.show()).checking, undefined);
});

test("The stores close the file of the pages", (t) => {
  const stores = openStores(join(folder("pages"), "db.sqlite"));
  stores.close();
  assert.throws(() => stores.pages.get("overview"), /not open/);
});
