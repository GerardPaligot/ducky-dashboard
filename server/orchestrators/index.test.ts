import { checkout } from "../fixture.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { renameSync } from "node:fs";
import { realGit } from "../git.ts";
import { toolErrors } from "../messages.ts";
import { discover } from "./index.ts";
import { createPaseo } from "./paseo.ts";

test("An action that holds its catalog sees what Git says now, and a page shows one moment", async () => {
  const read = async (catalog: Awaited<ReturnType<typeof discover>>) => {
    const listed = await catalog.git.worktrees(checkout);
    return [
      listed.get(checkout)?.branch,
      await catalog.git.defaultBranch(checkout),
    ];
  };
  const point = (branch: string, base: string) => {
    for (const [name, target] of [
      ["HEAD", "refs/heads/" + branch],
      ["refs/remotes/origin/HEAD", "refs/remotes/origin/" + base],
    ])
      execFileSync("git", ["symbolic-ref", name, target], { cwd: checkout });
  };
  point("before", "develop");
  const action = await discover(realGit, [], () => new Set());
  const page = await discover(realGit, [], () => new Set(), {
    saved: () => undefined,
  });
  const before = ["before", "origin/develop"];
  assert.deepEqual(await read(action), before);
  assert.deepEqual(await read(page), before);
  point("after", "trunk");
  assert.deepEqual(await read(action), ["after", "origin/trunk"]);
  assert.deepEqual(await read(page), before);
});

test("A followed checkout that moved is an error, not a missing CLI", async () => {
  // Node reports ENOENT for a missing command and for a missing folder.
  const paseo = createPaseo(async () => {
    throw Object.assign(Error(), { code: "ENOENT" });
  });
  const read = () => discover(realGit, [paseo], () => new Set());
  assert.deepEqual((await read()).errors, []);
  renameSync(checkout, checkout + "-moved");
  const catalog = await read();
  assert.deepEqual(catalog.errors, ["paseo"]);
  assert.match(toolErrors(catalog).paseo ?? "", /DUCKY_REPOSITORY/);
});
