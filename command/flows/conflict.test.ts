import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeable } from "../../server/final.fixture.ts";
import {
  automatic,
  taskId,
  uuid,
  world,
} from "../../server/workflows.fixture.ts";
import { flow, refuses } from "../flow.fixture.ts";

test("A merge is refused for a conflict, and needs a new code once it is solved", async (t) => {
  const w = await world(t, {
    ...{ ...automatic, review: undefined, conflicts: uuid(4) },
  });
  w.state.listed = true;
  const request = await w.launch();
  w.write(request);
  await w.observe();
  w.end(w.agent(request.requestId));
  w.openPull(request, {
    ...{ ...mergeable, taskIds: [taskId] },
    ...{ baseRefOid: "c".repeat(40), intoDefault: true },
  });
  w.state.openPulls = [w.state.pull!];
  const f = await flow(w, taskId);
  await f.after(() => w.observe());
  const asked = await f.act("merge", "1", "--json");
  const { code, shown } = JSON.parse(asked.text);
  assert.ok(shown.lines.includes("Method: Squash and merge"), asked.text);

  // Another merge was first.
  const confirm = [...["merge", "1", "--confirm"], code];
  await f.after(() => w.pull({ conflicts: true }));
  await refuses(f.act, confirm, /It has conflicts\. Nothing was merged/);
  assert.equal(await w.at(), "waiting conflicts");
  const solver = w.state.started.at(-1)!;
  assert.match(solver.prompt, /merge the latest/);

  await f.after(() => {
    w.pull({ conflicts: false, headRefOid: "b".repeat(40) });
    w.end(w.agent(solver.requestId));
  });
  // The first code was for another commit.
  await refuses(f.act, confirm, /Something changed since this code/);
  assert.deepEqual(w.state.merges, []);
  await f.step("merge", "1");
  assert.deepEqual(
    w.state.merges.map(({ head }) => head),
    ["b".repeat(40)],
  );
});
