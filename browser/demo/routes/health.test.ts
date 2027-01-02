import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { healthOf } from "../../../shared/health.ts";
import { repository } from "../data/basics.ts";
import { answer } from "../server.ts";
import { read } from "../state.ts";

const stateOf = () => healthOf(repository, read())!.state;

test("the checks of an untested branch run again once, then pass", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { commit } = healthOf(repository, read())!;
  const { id } = read().projects!.find((p) => p.repository === repository)!;
  const ask = async (value: unknown) => {
    const body = JSON.stringify(value);
    return (await answer("/api/page/rerun-checks", { method: "POST", body }))
      .status;
  };
  assert.equal(await ask({ projectId: id, commit: "f".repeat(40) }), 409);
  assert.equal(stateOf().kind, "untested");
  assert.equal(await ask({ projectId: id, commit }), 200);
  assert.deepEqual(stateOf(), { kind: "running", red: true });
  assert.equal(await ask({ projectId: id, commit }), 409);
  t.mock.timers.tick(5000);
  assert.deepEqual(stateOf(), { kind: "passed" });
});
