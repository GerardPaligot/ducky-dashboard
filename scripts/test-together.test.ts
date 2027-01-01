import "../testing/setup.ts";
import { world } from "./app.fixture.ts";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

// Worktrees where a test and a proof say when they started, and wait to be let go. They do
// not end when they are asked to.
function worktrees(...names: string[]) {
  const f = world();
  return names.map((name) => {
    const place = f.worktree(name);
    const at = (file: string) => join(f.top, `${name}-${file}`);
    const text = `
      import { existsSync, writeFileSync } from "node:fs";
      process.on("SIGTERM", () => {});
      writeFileSync(${JSON.stringify(at("pid"))}, String(process.pid));
      while (!existsSync(${JSON.stringify(at("go"))}))
        await new Promise((done) => setTimeout(done, 20));`;
    place.write("server/slow.test.ts", text);
    // Two agents rarely check the same files.
    place.write("server/work.ts", name);
    place.write("proofs/slow.mjs", text);
    const pid = () =>
      existsSync(at("pid")) ? Number(readFileSync(at("pid"), "utf8")) : 0;
    const works = () => {
      try {
        return process.kill(pid(), 0);
      } catch {
        return false;
      }
    };
    return {
      ...place,
      go: () => writeFileSync(at("go"), ""),
      works,
      started: async (run: ReturnType<typeof place.start>) => {
        while (!pid()) {
          assert.equal(run.child.exitCode ?? run.child.signalCode, null);
          await sleep(20);
        }
      },
      gone: async () => {
        for (let i = 0; works() && i < 500; i++) await sleep(20);
        assert.equal(works(), false);
      },
    };
  });
}

test("Full runs of several worktrees work at the same time", async () => {
  const places = worktrees("one", "two", "three");
  const [one, two, three] = places;
  const runs = [
    one.start("test.mjs"),
    two.start("test.mjs"),
    three.start("proof.mjs", ["all"]),
  ];
  // Each one started while the others still work.
  for (const [i, place] of places.entries()) await place.started(runs[i]);
  assert.ok(places.every((place) => place.works()));
  for (const place of places) place.go();
  for (const run of runs) {
    assert.equal(await run.ended, 0);
    assert.doesNotMatch(run.output(), /Full run/);
  }
});

for (const [script, ...args] of [["test.mjs"], ["proof.mjs", "all"]]) {
  test(`A killed ${script} leaves nothing, and stops nothing of another one`, async () => {
    const [one, two] = worktrees("one", "two");
    const killed = one.start(script, args);
    const other = two.start(script, args);
    await one.started(killed);
    await two.started(other);
    killed.child.kill("SIGKILL");
    await one.gone();
    assert.ok(two.works());
    two.go();
    assert.equal(await other.ended, 0);
  });

  test(`A full run of ${script} that works too long is stopped alone`, async () => {
    const [one, two] = worktrees("one", "two");
    const other = two.start(script, args);
    await two.started(other);
    const late = one.start(script, args, { DUCKY_RUN_SECONDS: "2" });
    assert.equal(await late.ended, 124);
    assert.match(
      late.output(),
      /^Full run: stopped after 2 seconds, with everything that it started\.$/m,
    );
    await one.gone();
    assert.ok(two.works());
    two.go();
    assert.equal(await other.ended, 0);
  });
}
