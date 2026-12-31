import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { complete, finished, investigating } from "./completions.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

// An agent whose workflow goes on when it writes code.
const writer = { request: { profile: "auto" } } as const;

test("A question about the task that had no answer leaves its end to the owner", async (t) => {
  const e = await investigating(t, writer);
  await e.ends(finished);
  await e.look();
  const at = new Date().toISOString();
  const event = {
    ...{ kind: "sent", at, to: "author", text: "Keep the old rows." },
    ...{ late: true, requestId: e.id },
  };
  const check = {
    ...{ requestId: uuid(77), head: "a".repeat(40), base: "main", at },
    events: [event],
  };
  e.sql(
    "UPDATE workflowRuns SET record=json_set(record,'$.checks',json(?)) WHERE id=?",
    JSON.stringify([check]),
    e.id,
  );
  await e.judge(complete);
  await e.look();
  assert.match(
    await e.says(),
    /needs you · .*You did not answer a question about this task, so you complete it\.$/,
  );
  assert.deepEqual(e.hub.writes, []);
});
