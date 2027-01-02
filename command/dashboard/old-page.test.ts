import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { addressOf } from "../../shared/page-calls.ts";
import { folder } from "../../testing/folder.ts";
import { findCall } from "./addresses.ts";
import { createDashboard } from "./serve.ts";

test("A page of another version changes nothing and reads nothing but the update", async (t) => {
  const passed: string[] = [];
  const socket = join(folder("d"), "dashboard.sock");
  const service = createServer((req, res) => {
    passed.push(req.method + " " + req.url);
    res.end("{}");
  }).listen(socket);
  const pages = folder("pages");
  const publish = (entry: string) =>
    writeFileSync(
      join(pages, "index.html"),
      `<script type="module" crossorigin src="${entry}"></script>`,
    );
  publish("/assets/index-one.js");
  const { local, token } = createDashboard({
    ...{ find: findCall, isOwn: async () => true, pages, socket },
  });
  local.listen(0, "127.0.0.1");
  t.after(() => {
    for (const one of [service, local]) one.closeAllConnections();
    for (const one of [service, local]) one.close();
  });
  await Promise.all([once(service, "listening"), once(local, "listening")]);
  const origin = "http://127.0.0.1:" + (local.address() as AddressInfo).port;
  const ask = async (path: string, entry?: string, method = "GET") => {
    const response = await fetch(origin + path, {
      method,
      headers: {
        ...{ origin, "x-ducky-token": token },
        ...(entry && { "x-ducky-page": entry }),
      },
    });
    const { error } = (await response.json()) as { error?: string };
    return error === undefined ? response.status : [response.status, error];
  };
  const older = [409, "Ducky was updated. Load this page again."];
  const pair = addressOf("pair");
  const overview = addressOf("overview", { now: true });
  const one = "/assets/index-one.js";
  assert.equal(await ask(overview, one), 200);
  assert.equal(await ask(pair, one, "POST"), 200);
  assert.deepEqual(passed.splice(0), [
    "GET /api/snapshot?now=1",
    "POST /api/pair",
  ]);

  publish("/assets/index-two.js");
  assert.deepEqual(await ask(overview, one), older);
  assert.deepEqual(await ask(pair, one, "POST"), older);
  // It does not say what it is.
  assert.deepEqual(await ask(pair, undefined, "POST"), older);
  // From before the calls had names.
  assert.deepEqual(await ask("/api/snapshot"), older);
  assert.deepEqual(await ask("/api/update", undefined, "POST"), older);
  assert.deepEqual(passed, []);
  // It then loads itself again.
  assert.equal(await ask("/api/update"), 200);
  assert.equal(await ask(addressOf("update"), one), 200);
  // An image cannot say it.
  const image = crypto.randomUUID();
  assert.equal(await ask(addressOf("screenshot", { id: image })), 200);
  assert.deepEqual(passed, [
    ...["GET /api/update", "GET /api/update"],
    "GET /api/screenshots/" + image,
  ]);
});
