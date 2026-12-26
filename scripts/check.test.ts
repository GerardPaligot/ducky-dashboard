import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("check.mjs", import.meta.url));

// Runs the script with an npm that records each check and fails the given ones.
function check(t: TestContext, names: string[], failing: string[] = []) {
  const bin = mkdtempSync(join(tmpdir(), "ducky-check-"));
  t.after(() => rmSync(bin, { recursive: true }));
  const log = join(bin, "log");
  writeFileSync(
    join(bin, "npm"),
    `#!/bin/sh
for name; do :; done
echo "$name" >> "${log}"
case " ${failing.join(" ")} " in
  *" $name "*) echo "Problem in $name" >&2; exit 2 ;;
esac
`,
    { mode: 0o755 },
  );
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [script, ...names],
    {
      encoding: "utf8",
      env: { ...process.env, PATH: bin + ":" + process.env.PATH },
    },
  );
  const ran = existsSync(log) ? readFileSync(log, "utf8") : "";
  return {
    status,
    stdout,
    stderr,
    ran: ran.split("\n").filter(Boolean).sort(),
  };
}

test("Without a name, every check runs and passes", (t) => {
  const { status, stdout, ran } = check(t, []);
  assert.equal(status, 0);
  assert.deepEqual(ran, ["build", "format", "test", "types"]);
  assert.doesNotMatch(stdout, /fail/i);
});

test("Each failed check is named, and the others still run", (t) => {
  const names = ["types", "build", "format"];
  const { status, stdout, ran } = check(t, names, ["types", "format"]);
  assert.equal(status, 1);
  assert.deepEqual(ran, ["build", "format", "types"]);
  assert.match(stdout, /^ok   build$/m);
  for (const name of ["types", "format"]) {
    assert.match(stdout, new RegExp(`^FAIL ${name}$`, "m"));
    assert.match(stdout, new RegExp(`^Problem in ${name}$`, "m"));
    assert.match(stdout, new RegExp(`^Failed: .*\\b${name}\\b`, "m"));
  }
  assert.doesNotMatch(stdout, /^Failed: .*build/m);
});

test("An unknown name is refused before any check runs", (t) => {
  const { status, stderr, ran } = check(t, ["types", "typos"]);
  assert.equal(status, 1);
  assert.match(stderr, /typos/);
  assert.deepEqual(ran, []);
});
