import "../testing/setup.ts";
import { folder } from "../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wayOf } from "../services/ways.ts";
import { createCommands } from "./sources/commands.ts";
import { openSettings, UnreadableSettings } from "./storage/settings.ts";
import { isFromBefore, openWays } from "./ways.ts";

const usual = "/home/sample/.agents/skills/asana-cli/scripts/asana-agent";

function world(text?: string) {
  const file = join(folder("ways"), "settings.json");
  if (text !== undefined) writeFileSync(file, text);
  const opened: string[] = [];
  const started: unknown[] = [];
  const open = (existed: boolean) => {
    const ways = openWays(
      openSettings(file),
      existed,
      ({ prefix }) => {
        opened.push(prefix);
        return { read: async () => ({}), again: async () => false };
      },
      "/home/sample",
    );
    const read = createCommands({
      ...ways,
      start: async (_command, _args, _heard, as) => started.push(as?.file),
    });
    return { ...ways, ask: () => read("asana-cli", []) };
  };
  const saved = () => JSON.parse(readFileSync(file, "utf8"));
  return { file, open, opened, saved, started };
}

test("A database of before keeps its launcher, also when the file is missing", async () => {
  const w = world('{"services":{"asana":{"workspace":"1"}},"later":2}');
  const ways = w.open(true);
  assert.equal(existsSync(usual), false);
  assert.deepEqual(w.saved(), {
    services: {
      asana: {
        workspace: "1",
        launcher: { command: usual, skill: "asana-cli" },
      },
    },
    later: 2,
  });
  await ways.ask();
  assert.deepEqual([w.started, w.opened], [[usual], []]);
  // The page gets no path.
  assert.deepEqual(ways.shown(), {
    asana: { kind: "launcher", skill: "asana-cli" },
  });
  // The next start changes nothing, whatever it finds.
  const before = readFileSync(w.file, "utf8");
  w.open(false);
  assert.equal(readFileSync(w.file, "utf8"), before);
});

test("A new home uses the public command, and stays with it", async () => {
  const w = world();
  await w.open(false).ask();
  assert.deepEqual(w.saved(), { services: { asana: { launcher: null } } });
  w.open(true);
  assert.deepEqual(w.saved(), { services: { asana: { launcher: null } } });
  assert.deepEqual(w.started, ["asana-cli"]);
  assert.deepEqual(wayOf("asana"), { kind: "public" });
});

test("Without its settings, each installation returns to its first way", () => {
  const db = (name: string) => join(folder("ways"), name);
  const old = db("old.sqlite");
  writeFileSync(old, "");
  const own = db("new.sqlite");
  // The first start of this version, then one after the owner removed the settings.
  for (const [path, launcher] of [
    [old, { command: usual, skill: "asana-cli" }],
    [own, null],
  ] as const) {
    for (const _ of [1, 2]) {
      const w = world();
      w.open(isFromBefore(path));
      assert.deepEqual(w.saved(), { services: { asana: { launcher } } });
      writeFileSync(path, "");
    }
  }
});

test("Settings that cannot be read save nothing and start no command, until they can", async () => {
  const w = world("{");
  const ways = w.open(true);
  await assert.rejects(ways.ask(), UnreadableSettings);
  assert.deepEqual(ways.shown(), { asana: { kind: "unknown" } });
  assert.equal(readFileSync(w.file, "utf8"), "{");
  assert.deepEqual([w.started, w.opened], [[], []]);
  writeFileSync(w.file, '{"services":{"asana":{"launcher":null}}}');
  await ways.ask();
  assert.deepEqual([w.started, w.opened], [["asana-cli"], ["ASANA_"]]);
});
