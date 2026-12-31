import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { folder, temporaryName } from "../../testing/folder.ts";
import { OwnedFailure, runOwned, stopOwned } from "./owner-command.ts";

// Each command here is invented, and works only in a temporary folder.

process.env.HOME = folder("home");

const isLinux = process.platform === "linux";

const quoted = (path: string) => `'${path}'`;

async function failure(run: Promise<unknown>) {
  const error = await run.then(
    () => assert.fail("It worked"),
    (error: unknown) => error,
  );
  assert.ok(error instanceof OwnedFailure);
  // The log can keep it.
  assert.equal(error.message, "A command of the owner failed");
  return { kind: error.kind, reason: error.reason };
}

function runs(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(is: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (is()) return;
    await sleep(100);
  }
  assert.fail("It did not happen in 10 seconds");
}

const pidIn = (file: string) => Number(readFileSync(file, "utf8"));

// A program with a session of its own, which only its mark ties to the command.
const inSession = (file: string) =>
  `${quoted(process.execPath)} -e "require('node:child_process').spawn(process.execPath, ['-e', 'require(\\"node:fs\\").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)', process.argv[1]], { detached: true, stdio: 'ignore' }).unref()" ${quoted(file)}`;

test("A command gives its output, in the home folder", async () => {
  const { stderr, stdout } = await runOwned("pwd; echo é; echo note >&2", []);
  assert.equal(stdout.split("\n")[1], "é");
  assert.ok(stdout.startsWith(process.env.HOME!));
  assert.equal(stderr, "note\n");
});

test("An ID is one plain argument", async () => {
  const place = folder("plain");
  for (const id of ["a;touch x", "$(touch x)", "`touch x`", "--help", "a b"]) {
    const { stdout } = await runOwned(
      `cd ${quoted(place)} && printf '%s|%s' "$#" "$1"`,
      [id],
    );
    assert.equal(stdout, "1|" + id);
  }
  assert.deepEqual(readdirSync(place), []);
});

test("A command that fails says why, without a value of the environment", async () => {
  process.env.SAMPLE_SECRET = "invented-value-123";
  assert.deepEqual(
    await failure(
      runOwned(
        "echo first >&2; echo 'No access with invented-value-123' >&2; exit 3",
        [],
      ),
    ),
    { kind: "failed", reason: "No access with <SAMPLE_SECRET>" },
  );
  assert.deepEqual(await failure(runOwned("exit 3", [])), {
    ...{ kind: "failed", reason: "It ended with code 3." },
  });
  const { kind, reason } = await failure(runOwned("no-such-program-here", []));
  assert.equal(kind, "failed");
  assert.match(reason, /not found.* Is the program installed for Ducky too\?$/);
});

test("A line that was cut at its start is not shown", async () => {
  process.env.SAMPLE_SECRET = "invented-value-123";
  const { reason } = await failure(
    runOwned(`printf 'invented-value-123%03990d' 0 >&2; exit 1`, []),
  );
  assert.equal(reason, "It ended with code 1.");
});

test("A command gets only the names of the list", async () => {
  process.env.DUCKY_SAMPLE = "private";
  process.env.SAMPLE_TOKEN = "private";
  const { stdout } = await runOwned("env", []);
  const names = stdout
    .split("\n")
    .flatMap((line) => line.match(/^([A-Z_a-z0-9]+)=/)?.[1] ?? [])
    // The shell sets the first ones, and the tests the last ones.
    .filter((name) => !/^(PWD|OLDPWD|SHLVL|_|__CF.*|GIT_TRACE2.*)$/.test(name));
  const known = [
    ...["HOME", "USER", "LOGNAME", "SHELL", "PATH", "LANG", "LC_ALL"],
    ...["LC_CTYPE", "TZ", temporaryName, "XDG_CONFIG_HOME", "XDG_DATA_HOME"],
    ...["XDG_CACHE_HOME", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"],
    // A random mark that opens nothing.
    "DUCKY_GUARD",
  ];
  assert.deepEqual(
    names.filter((name) => !known.includes(name)),
    [],
  );
  assert.ok(names.includes("PATH"));
});

test("A command that is too slow is stopped, and nobody knows what it did", async () => {
  const file = join(folder("slow"), "pid");
  assert.deepEqual(
    await failure(
      runOwned(`echo $$ > ${quoted(file)}; sleep 60; true`, [], { seconds: 1 }),
    ),
    { kind: "unknown", reason: "It did not end in time." },
  );
  assert.ok(!runs(pidIn(file)));
});

test("More than 2 MB stops the command", async () => {
  assert.deepEqual(await failure(runOwned("yes", [])), {
    ...{ kind: "unknown", reason: "It printed more than 2 MB." },
  });
  const { stdout } = await runOwned("head -c 2000000 /dev/zero", []);
  assert.equal(stdout.length, 2_000_000);
});

test("A signal says nothing about what the command did", async () => {
  const { kind } = await failure(runOwned("kill -9 $$", []));
  assert.equal(kind, "unknown");
  assert.equal(
    (await failure(runOwned("sh -c 'kill -9 $$'; exit $?", []))).kind,
    "unknown",
  );
});

test("Nothing that a command started stays after it", async () => {
  const place = folder("children");
  const [first, second] = ["first", "second"].map((name) => join(place, name));
  await runOwned(
    `sleep 60 > /dev/null 2>&1 & echo $! > ${quoted(first)}; ${inSession(second)}; while [ ! -s ${quoted(second)} ]; do sleep 0.1; done`,
    [],
  );
  for (const file of [first, second]) assert.ok(!runs(pidIn(file)), file);
});

test(
  "What escapes and holds the output gives no certain answer",
  { skip: !isLinux && "It needs setsid." },
  async () => {
    const file = join(folder("escaped"), "pid");
    // The guard can see it before it escapes, and then ends it.
    for (let i = 0; i < 5; i++) {
      const start = Date.now();
      const said = await runOwned(
        // Without its mark and its parent, the guard does not know it.
        `(env -i /usr/bin/setsid /bin/sh -c 'echo $$ > "$0"; exec sleep 20' ${quoted(file)} &); while [ ! -s ${quoted(file)} ]; do :; done`,
        [],
      ).catch((error: unknown) => error);
      const pid = pidIn(file);
      rmSync(file);
      if (!runs(pid)) continue;
      process.kill(pid, "SIGKILL");
      assert.ok(Date.now() - start >= 2900);
      assert.ok(said instanceof OwnedFailure);
      assert.equal(said.kind, "unknown");
      assert.equal(
        said.reason,
        "Something that the command started did not end.",
      );
      return;
    }
    assert.fail("Nothing escaped");
  },
);

test("A guard that says nothing leaves no command", async () => {
  const place = folder("silent");
  const guard = join(place, "guard.mjs");
  const file = join(place, "pid");
  writeFileSync(
    guard,
    `import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
let child;
process.on("message", () => {
  child = spawn("sleep", ["60"], { detached: true, stdio: "inherit" });
  writeFileSync(${JSON.stringify(file)}, String(child.pid));
});
process.on("disconnect", () => { child.kill("SIGKILL"); setInterval(() => {}, 1000); });
`,
  );
  const less = { guard, answer: 1500, kill: 300 };
  assert.deepEqual(await failure(runOwned("true", [], less)), {
    ...{ kind: "unknown", reason: "Ducky got no answer." },
  });
  await until(() => !runs(pidIn(file)));
});

test("Everything ends when Ducky stops, and when it is killed", async () => {
  const place = folder("killed");
  const [here, there] = ["here", "there"].map((name) => join(place, name));
  const text = (file: string) => `echo $$ > ${quoted(file)}; sleep 60; true`;
  const stopped = failure(runOwned(text(here), []));
  await until(() => existsSync(here) && !!pidIn(here));
  stopOwned();
  assert.equal((await stopped).kind, "unknown");
  assert.ok(!runs(pidIn(here)));

  const module = fileURLToPath(new URL("owner-command.ts", import.meta.url));
  const ducky = spawn(
    process.execPath,
    [
      ...["--import", "tsx", "--input-type=module", "-e"],
      `const { runOwned } = await import(${JSON.stringify(module)}); await runOwned(${JSON.stringify(text(there))}, []);`,
    ],
    { stdio: "ignore", cwd: fileURLToPath(new URL("../..", import.meta.url)) },
  );
  await until(() => existsSync(there) && !!pidIn(there));
  ducky.kill("SIGKILL");
  await until(() => !runs(pidIn(there)));
});
