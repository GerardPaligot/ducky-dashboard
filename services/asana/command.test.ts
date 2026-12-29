import "../../testing/setup.ts";
import { folder } from "../../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCommands } from "../../server/sources/commands.ts";
import { guard } from "../../server/sources/guard.ts";
import { createLimits } from "../../server/sources/limits.ts";
import { createFailureLog, explain } from "../../server/sources/problems.ts";
import { start } from "../../server/sources/run.ts";
import { createVariables } from "../../server/sources/variables.ts";
import { openSettings } from "../../server/storage/settings.ts";
import { openWays } from "../../server/ways.ts";

const secret = "sample-token";
const ask = ["users", "get", "--user", "me"];

// Pretend programs that write what they got: the public command in the PATH, a launcher and
// a login shell.
function world(t: { after(done: () => void): void }) {
  const home = folder("asana-command");
  const { PATH } = process.env;
  process.env.PATH = home + ":" + PATH;
  t.after(() => void (process.env.PATH = PATH));
  const file = (name: string) => join(home, name);
  const program = (name: string, text: string) =>
    writeFileSync(
      file(name),
      `#!/bin/sh\necho "$ASANA_ACCESS_TOKEN|$ASANA_CLI_OUTPUT|$*" >>'${file(name)}.calls'\n${text}\n`,
      { mode: 0o755 },
    );
  const calls = (name: string) =>
    existsSync(file(name) + ".calls")
      ? readFileSync(file(name) + ".calls", "utf8")
          .trim()
          .split("\n")
      : [];
  const profile = (token: string) =>
    program("shell", `export ASANA_ACCESS_TOKEN='${token}'\neval "$4"`);
  const answers = `echo '{"data":{"gid":"9"}}'`;
  program("asana-cli", answers);
  program("launcher", answers);
  profile(secret);
  const lines: string[] = [];
  const log = createFailureLog((line) => lines.push(line));
  const settings = file("settings.json");
  const open = (launcher?: string) => {
    writeFileSync(
      settings,
      JSON.stringify({
        services: {
          asana: {
            launcher: launcher
              ? { command: file(launcher), skill: "sample" }
              : null,
          },
        },
      }),
    );
    const ways = openWays(openSettings(settings), true, (names) =>
      createVariables({
        ...{ ...names, env: {}, shell: file("shell"), note: log.note },
        limits: { pause: 0 },
      }),
    );
    const read = guard(createCommands({ start, ...ways }), log, createLimits());
    return { ways, read };
  };
  return { answers, calls, lines, open, profile, program, settings };
}

test("The public command gets the variables of the shell, and answers with JSON", async (t) => {
  const w = world(t);
  const { read } = w.open();
  assert.deepEqual(await read("asana-cli", ask), { data: { gid: "9" } });
  await read("asana-cli", ask);
  const call = `${secret}|json|users get --user me`;
  assert.deepEqual(w.calls("asana-cli"), [call, call]);
  assert.equal(w.calls("shell").length, 1);
  assert.equal(process.env.ASANA_ACCESS_TOKEN, undefined);
});

test("A launcher is the only command, also when it fails", async (t) => {
  const w = world(t);
  const { read } = w.open("launcher");
  assert.deepEqual(await read("asana-cli", ask), { data: { gid: "9" } });
  assert.deepEqual(w.calls("launcher"), ["||users get --user me"]);
  for (const problem of [
    "MISSING_CREDENTIAL",
    "Asana API returned HTTP 401",
    "Asana API returned HTTP 403",
    "anything",
  ]) {
    w.program("launcher", `echo '${problem}' >&2; exit 1`);
    await assert.rejects(read("asana-cli", ask));
  }
  const absent = w.open("absent");
  await assert.rejects(absent.read("asana-cli", ask), (error) => {
    assert.match(explain("Asana", error), /launcher was not found/);
    return true;
  });
  assert.deepEqual([w.calls("asana-cli"), w.calls("shell")], [[], []]);
});

for (const problem of ["MISSING_CREDENTIAL", "Asana API returned HTTP 401"])
  test(`After ${problem}, a new token of the shell works with one more try`, async (t) => {
    const w = world(t);
    w.program(
      "asana-cli",
      `[ "$ASANA_ACCESS_TOKEN" = new ] || { echo '${problem}' >&2; exit 1; }; ${w.answers}`,
    );
    const { read, ways } = w.open();
    // The same token again is no reason to repeat the command.
    const error = await read("asana-cli", ask).then(
      () => assert.fail("It worked"),
      (error: Error) => error,
    );
    assert.equal(w.calls("asana-cli").length, 1);
    const said = JSON.stringify([
      ...[{ ...error }, error.message, String(error.stack), w.lines],
      ...[explain("Asana", error), ways.shown()],
      readFileSync(w.settings, "utf8"),
    ]);
    assert.ok(!said.includes(secret));
    w.profile("new");
    assert.deepEqual(await read("asana-cli", ask), { data: { gid: "9" } });
    assert.equal(w.calls("asana-cli").length, 3);
  });

test("Without the public command, the sentence says how to install it", async (t) => {
  const w = world(t);
  const { read } = w.open();
  process.env.PATH = folder("empty");
  await assert.rejects(read("asana-cli", ask), (error) => {
    assert.match(explain("Asana", error), /npm install --global/);
    return true;
  });
});
