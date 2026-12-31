import "../testing/setup.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, cpSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { folder } from "../testing/folder.ts";
import { readSettings } from "./settings.ts";
import { hashOf, paths } from "./wire.ts";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = join(here, "..");
const textOf = (name: string) => readFileSync(join(here, name), "utf8");

// What the Dockerfile puts beside index.ts.
const copied = [...textOf("Dockerfile").matchAll(/^COPY (.+) \.\/$/gm)].flatMap(
  ([, names]) => names.split(" "),
);

test("The files of the container start alone, answer and stop", async (t) => {
  const at = folder("relay");
  for (const name of copied) copyFileSync(join(here, name), join(at, name));
  mkdirSync(join(at, "node_modules"));
  cpSync(join(root, "node_modules/ws"), join(at, "node_modules/ws"), {
    recursive: true,
  });
  const key = "k".repeat(43);
  const env = { RELAY_ALLOW: hashOf(key), RELAY_PORT: "0" };
  const relay = spawn(process.execPath, ["index.ts"], { cwd: at, env });
  t.after(() => relay.kill("SIGKILL"));
  let said = "";
  relay.stderr.on("data", (part) => (said += part));
  const port = await new Promise<string>((resolve, reject) => {
    relay.stdout.on("data", (part) => {
      said += part;
      const found = /listens on port (\d+)\.\n/.exec(said)?.[1];
      if (found) resolve(found);
    });
    relay.on("exit", () => reject(Error(said)));
  });
  const ws = new WebSocket(`ws://127.0.0.1:${port}${paths.ducky}`, {
    headers: { authorization: "Bearer " + key },
  });
  await once(ws, "open");
  relay.kill("SIGTERM");
  await once(ws, "close");
  const [code] = relay.exitCode === null ? await once(relay, "exit") : [0];
  assert.equal(code, 0, said);
  assert.ok(!said.includes(key) && !said.includes(hashOf(key)));
});

test("A wrong setting stops the relay with one sentence", async (t) => {
  const env = { RELAY_ALLOW: "secret-value" };
  const relay = spawn(process.execPath, ["index.ts"], { cwd: here, env });
  t.after(() => relay.kill("SIGKILL"));
  let said = "";
  relay.stderr.on("data", (part) => (said += part));
  const [code] = await once(relay, "close");
  assert.equal(code, 1);
  assert.match(said, /^RELAY_ALLOW must .+\n$/);
  assert.ok(!said.includes("secret-value"));
});

test("The relay imports only Node, ws and its own files", () => {
  const code = copied.filter((name) => name.endsWith(".ts"));
  assert.ok(code.length > 2);
  for (const name of code)
    for (const [, from] of textOf(name).matchAll(/ from "([^"]+)"/g))
      assert.ok(
        from.startsWith("node:") ||
          from === "ws" ||
          (from.startsWith("./") && code.includes(from.slice(2))),
        `${name} imports ${from}`,
      );
});

test("Both locks have the same ws, and the example has every setting", () => {
  const lock = (path: string) =>
    JSON.parse(readFileSync(path, "utf8")).packages["node_modules/ws"];
  assert.deepEqual(
    lock(join(here, "package-lock.json")).integrity,
    lock(join(root, "package-lock.json")).integrity,
  );
  const example = Object.fromEntries(
    [...textOf("example.env").matchAll(/^(\w+)=(.*)$/gm)].map(
      ([, name, value]) => [name, value],
    ),
  );
  const used = textOf("settings.ts").match(/RELAY_\w+/g)!;
  assert.deepEqual(Object.keys(example).sort(), [...new Set(used)].sort());
  // Only the address where it listens is not the usual one.
  const { allow, ...given } = readSettings(example);
  const { allow: _, ...usual } = readSettings({ RELAY_ALLOW: [...allow][0] });
  assert.deepEqual(given, { ...usual, host: "0.0.0.0" });
});
