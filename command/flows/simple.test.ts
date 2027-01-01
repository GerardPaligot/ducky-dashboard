import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { automatic, world } from "../../server/workflows.fixture.ts";
import { flow } from "../flow.fixture.ts";

test("A task goes from its start to its pull request", async (t) => {
  const w = await world(t, { ...automatic, review: undefined });
  w.state.listed = true;
  const f = await flow(w, "example/app#1");
  assert.equal((await f.state()).kind, "start");

  const { ids } = await f.step("start", "1", "--bot", w.bots[0].name);
  assert.deepEqual(
    w.state.started.map((s) => s.requestId),
    [ids.launch],
  );
  const request = { ...w.approved(), requestId: ids.launch };
  assert.deepEqual(await f.state(), {
    ...{ kind: "run", label: "Writing the code", tone: "running" },
    ...{ needsYou: false, pulls: [] },
  });

  // The agent ends its work, and Ducky asks it to open the pull request.
  await f.after(() => w.write(request));
  assert.equal(w.state.sent.length, 1);
  const open = await f.after(() => {
    w.end(w.agent(ids.launch));
    w.openPull(request, { mine: true, taskIds: ["example/app#1"] });
    w.state.openPulls = [w.state.pull!];
  });
  assert.deepEqual(open, {
    ...{ kind: "run", label: "Ready for you", tone: open.tone },
    ...{ needsYou: true, pulls: [7] },
  });
  assert.match(await f.ducky("task", "1"), /\nNeeds you: Ready for you\n/);
});
