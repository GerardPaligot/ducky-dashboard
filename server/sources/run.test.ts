import "../../testing/setup.ts";
import "../fixture.ts";
import { folder } from "../../testing/folder.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "./run.ts";

test("A command that prints nothing succeeds, and one that fails keeps its reason", async (t) => {
  const bin = folder("bin");
  const gh = join(bin, "gh");
  const path = process.env.PATH;
  t.after(() => (process.env.PATH = path));
  // Only this folder, so that the real gh can never answer.
  process.env.PATH = bin;
  const says = (script: string) => {
    writeFileSync(gh, "#!/bin/sh\n" + script);
    chmodSync(gh, 0o755);
    return run("gh", ["sample"]);
  };
  assert.equal(await says("exit 0"), "");
  assert.deepEqual(await says(`echo '{"number":7}'`), { number: 7 });
  await assert.rejects(says("echo Refused >&2; exit 1"), {
    stderr: "Refused\n",
  });
  await assert.rejects(says("echo 'not JSON'"));
});
