import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test, type TestContext } from "node:test";
import { refuses, terminal, twice } from "../../command/flow.fixture.ts";
import { newDatabase } from "../../testing/database.ts";
import { folder } from "../../testing/folder.ts";
import { actions } from "../actions/index.ts";
import { type Context } from "../context.ts";
import { pairing, start } from "../access.fixture.ts";
import { cut } from "../lost.fixture.ts";
import { openDevices } from "../storage/devices.ts";

const pair = ["device", "pair", "--json"];

async function remote(t: TestContext) {
  const dbPath = newDatabase(join(folder("db"), "ducky.db"));
  const ducky = await start(t, { dbPath });
  const db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  const { act } = terminal({
    ...{
      page: () => ({ origin: ducky.origin, socket: ducky.socket }),
      root: folder("none"),
    },
    services: { dbPath },
  } as unknown as Parameters<typeof terminal>[0]);
  const json = async (...args: string[]) => {
    const { code, text } = await act(...args);
    assert.equal(code, 0, text);
    return JSON.parse(text);
  };
  return {
    ...{ act, db, dbPath, ducky, json },
    sql: (text: string) => void db.exec(text),
    // A device that gives this key.
    give: async (key: string) =>
      (
        await ducky.send(
          "device",
          { method: "POST", path: pairing },
          {},
          JSON.stringify({ key }),
        )
      ).status,
    everything: () =>
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map(({ name }) =>
          JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()),
        )
        .join("\n"),
  };
}

const offered = async (r: Awaited<ReturnType<typeof remote>>) => {
  const answer = await fetch(r.ducky.origin + "/api/devices/key", {
    method: "POST",
    headers: {
      ...{ ...r.ducky.token, origin: r.ducky.origin },
      "content-type": "application/json",
    },
    body: "{}",
  });
  return (await answer.json()).key as string;
};

test("Only the code makes the key of a device, and only its answer has it", async (t) => {
  const r = await remote(t);
  const older = await offered(r);
  const { code, shown } = await r.json(...pair);
  assert.match(shown.warnings.join(" "), /gets the whole page/);
  // Nothing replaced the key from before.
  assert.equal(await r.give(older), 200);

  const confirm = [...pair, "--confirm", code];
  const { once, says } = await r.json(...confirm);
  assert.match(says, /only once/);
  assert.ok(once.until);
  const again = await r.json(...confirm);
  assert.deepEqual([again.state, again.once], ["done", undefined]);
  const kept = r.everything();
  for (const key of [once.text, once.text.replace("-", "")])
    assert.ok(!kept.includes(key));
  assert.equal(await r.give(once.text), 200);
  assert.equal(await r.give(once.text), 403);
});

test("After a stop of Ducky, the code of a key says that nothing was done", async (t) => {
  const r = await remote(t);
  const { code } = await r.json(...pair);
  const confirm = [...pair, "--confirm", code];
  await r.json(...confirm);
  cut(r as unknown as Parameters<typeof cut>[0]);
  await refuses(r.act, confirm, /Nothing was done/);
});

test("Without remote access, there is no code for a key", async () => {
  const { draft } = actions.find((a) => a.name === "device-pair")!;
  await assert.rejects(
    draft({} as Context, undefined, {}, () => ""),
    /Remote access is off/,
  );
});

test("The notifications of a device change, and the device is removed", async (t) => {
  const r = await remote(t);
  await r.give(await offered(r));
  const store = openDevices(r.dbPath);
  t.after(() => store.close());
  const [{ id, name }] = store.list();
  const change = ["device", "notifications", name];
  await refuses(r.act, [...change, "titles", "on"], /Only its own page/);
  const to = { endpoint: "https://push.example.com/one" } as never;
  const choices = { agents: true, prs: true, titles: false };
  store.subscribe(id, to, choices);
  const now = () => store.subscriptions()[0]?.choices;
  const { shown } = await twice(r.act, ...change, "titles", "on");
  assert.match(shown.lines.join(" "), /off → on/);
  assert.equal(now().titles, true);
  // Less needs no code.
  assert.equal((await r.act(...change, "prs", "off")).code, 0);
  assert.deepEqual([now().prs, now().titles], [false, true]);
  // No command brings them back, so all of them need one.
  const none = await twice(r.act, ...change, "off");
  assert.match(none.shown.warnings[0], /Only the page of the device/);
  assert.equal(now(), undefined);
  await twice(r.act, "device", "remove", name);
  assert.deepEqual(store.list(), []);
});
