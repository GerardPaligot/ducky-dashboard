import "./git.fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { folder } from "./prepared.fixture.ts";

const execute = promisify(execFile);

test("An answer of Git stays until a command can change it", async () => {
  const cwd = folder("git");
  const ask = async (...args: string[]) =>
    (await execute("git", args, { cwd })).stdout.trim();
  // The fixture does not see these.
  const unseen = (...args: string[]) => execFileSync("git", args, { cwd });
  unseen("init", "-q");
  const origin = () => ask("remote", "get-url", "origin");

  await assert.rejects(origin());
  unseen("remote", "add", "origin", "one");
  assert.equal(await origin(), "one");

  unseen("remote", "set-url", "origin", "two");
  writeFileSync(join(cwd, "draft.txt"), "");
  assert.equal(await ask("status", "--porcelain"), "?? draft.txt");
  assert.equal(await origin(), "one");
  writeFileSync(join(cwd, "other.txt"), "");
  assert.match(await ask("status", "--porcelain"), /other/);

  // A change that works, and one that fails.
  let url = "two";
  for (const args of [
    ["config", "user.name", "T"],
    ["remote", "remove", "missing"],
  ]) {
    const change = ask(...args).catch(() => {});
    assert.equal(await origin(), url);
    await change;
    url = args[0];
    unseen("remote", "set-url", "origin", url);
    assert.equal(await origin(), url);
  }
});
