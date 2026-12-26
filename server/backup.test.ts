import { fakeServices } from "./services.fixture.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDucky } from "./server.ts";
import { sourcesOf } from "./sources/sources.fixture.ts";

test("Watching keeps a daily copy, and a failure shows until it works", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "ducky-daily-"));
  t.after(() => rmSync(folder, { recursive: true }));
  const { local, observe } = createDucky({
    ...fakeServices,
    ...sourcesOf(async () => {
      throw Error("offline");
    }),
    dbPath: join(folder, "test.sqlite"),
    orchestrators: [],
  });
  local.listen(0, "127.0.0.1");
  t.after(() => local.close());
  await once(local, "listening");
  const { port } = local.address() as { port: number };
  const notice = async () =>
    (await (await fetch(`http://127.0.0.1:${port}/api/snapshot`)).json()).errors
      .backup;
  const backups = join(folder, "backups");
  writeFileSync(backups, "in the way");
  await observe();
  assert.match(await notice(), /could not be made/);
  rmSync(backups);
  await observe();
  assert.equal(await notice(), undefined);
  assert.match(readdirSync(backups).join(), /^daily-[\d-]+\.sqlite$/);
});
