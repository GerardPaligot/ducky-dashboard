import "../../testing/setup.ts";
import { checkout } from "../fixture.ts";
import { test } from "node:test";
import { diskHere } from "../computers/disk.ts";
import assert from "node:assert/strict";
import { memory } from "../repositories.fixture.ts";
import { discover } from "./index.ts";

test("An action that holds its catalog sees what Git says now, and a page shows one moment", async () => {
  const read = async (catalog: Awaited<ReturnType<typeof discover>>) => {
    const listed = await catalog.git.worktrees(checkout);
    return [
      listed.get(checkout)?.branch,
      await catalog.git.defaultBranch(checkout),
    ];
  };
  const point = (branch: string, base: string) => {
    memory.checkout(checkout, { create: branch });
    memory.setDefault(checkout, base);
  };
  memory.commit(checkout);
  point("before", "develop");
  const action = await discover(
    { disk: diskHere, git: memory.git },
    [],
    () => new Set(),
  );
  const page = await discover(
    { disk: diskHere, git: memory.git },
    [],
    () => new Set(),
    {
      saved: () => undefined,
    },
  );
  const before = ["before", "origin/develop"];
  assert.deepEqual(await read(action), before);
  assert.deepEqual(await read(page), before);
  point("after", "trunk");
  assert.deepEqual(await read(action), ["after", "origin/trunk"]);
  assert.deepEqual(await read(page), before);
});
