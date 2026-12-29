import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openSettings, settingsFile } from "./settings.ts";

const updates = { repository: "example/ducky" };

test("The settings are beside the database, also a scratch one", () => {
  const home = folder("settings");
  const path = settingsFile(join(home, "scratch.sqlite"));
  assert.equal(path, join(home, "settings.json"));
  const settings = openSettings(path);
  assert.deepEqual(settings.read(), {});
  assert.deepEqual(readdirSync(home), []);
  settings.change((now) => ({ ...now, updates }));
  assert.deepEqual(readdirSync(home), ["settings.json"]);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.deepEqual(openSettings(path).read(), { updates });
});

test("A change keeps what this version does not know", () => {
  const path = join(folder("settings"), "settings.json");
  const later = {
    launcher: { path: "/work/launcher" },
    services: {
      asana: {
        ...{ workspace: "1", skill: "sample" },
        launcher: { command: "/work/launcher", skill: "sample", later: true },
      },
      other: { launcher: null },
    },
    remote: {
      ...{ origin: "https://ducky.example.com", server: "user@server" },
      gateway: { folder: "/work", listen: "", allow: [], later: true },
    },
  };
  writeFileSync(path, JSON.stringify(later));
  openSettings(path).change((now) => ({ ...now, updates }));
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), {
    ...later,
    updates,
  });
});

test("A file that Ducky cannot read stays as it is", () => {
  const path = join(folder("settings"), "settings.json");
  for (const text of [
    "{",
    "[]",
    '{"updates":{"repository":"../.."}}',
    '{"services":{"asana":{"workspace":1}}}',
    // A launcher always has a whole path and a skill.
    '{"services":{"asana":{"launcher":{"command":"/work/launcher"}}}}',
    '{"services":{"asana":{"launcher":{"command":"launcher","skill":"a"}}}}',
    '{"services":{"asana":{"launcher":{"command":"/work/a","skill":"-a b"}}}}',
    '{"remote":{"origin":"https://ducky.example.com"}}',
  ]) {
    writeFileSync(path, text);
    const settings = openSettings(path);
    const refused = { message: /^Ducky cannot read settings\.json\./ };
    assert.throws(() => settings.read(), refused, text);
    assert.throws(() => settings.change((now) => now), refused, text);
    assert.equal(readFileSync(path, "utf8"), text);
  }
});
