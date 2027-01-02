import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type WorktreeCheck } from "../../shared/schema/worktrees.ts";
import { mergePull } from "./routes/merge.ts";
import { mergeCheck, worktrees } from "./routes/worktrees.ts";
import { openScene, scenes } from "./scenes.ts";
import { read } from "./state.ts";

const state = () => JSON.stringify([read(), mergeCheck]);

// What the demo knows about the worktrees of a pull request, without a wait.
async function known(url: string) {
  const route = worktrees.find(
    (r) => "path" in r && r.path === "/api/worktrees/check",
  )!;
  const { checking, list } = (await route.answer({} as never)) as WorktreeCheck;
  const own = list!.worktrees.filter((w) => w.pulls?.includes(url));
  return { checking, groups: own.map((w) => w.group).sort() };
}

test("The check of a merge comes later, and is ready at once in its scene", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const [first, second] = [8428, 8426].map(
    (number) => read().prs.find((p) => p.number === number)!.url,
  );
  const before = await known(first);
  mergePull(first, "you");
  assert.deepEqual(await known(first), { ...before, checking: true });
  t.mock.timers.tick(1500);
  assert.deepEqual(await known(first), {
    checking: false,
    groups: ["risk", "safe"],
  });
  openScene("?demo=merge-checked");
  mergePull(second, "you");
  assert.deepEqual(await known(second), {
    checking: false,
    groups: ["safe", "safe"],
  });
  mergeCheck.ready = false;
});

test("Each scene opens another state at once, and plays nothing after it", (t) => {
  const timer = t.mock.method(globalThis, "setTimeout", () => {
    throw Error("A scene waits.");
  });
  for (const name of Object.keys(scenes)) {
    const before = state();
    openScene("?demo=" + name);
    assert.notEqual(state(), before, name);
  }
  assert.equal(timer.mock.callCount(), 0);
});

test("The demo without a scene stays as it is, and a wrong name is an error", () => {
  const before = state();
  for (const search of ["?demo", "?demo=", ""]) openScene(search);
  assert.equal(state(), before);
  assert.throws(() => openScene("?demo=nothing"), /no scene nothing/);
});
