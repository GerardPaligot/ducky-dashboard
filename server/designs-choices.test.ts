import "../testing/setup.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { refused, studio } from "./designs.fixture.ts";
import { openChoices } from "./storage/choices.ts";

test("a change of a design is one decision of the owner, also when it is sent twice", async (t) => {
  const s = await studio(t);
  await s.designed();
  const { version } = (await s.detail()).now!;
  const text = "Keep the old names.";
  const request = {
    ...{ type: "change", id: s.ids.design, requestId: randomUUID() },
    ...{ version, text },
  };
  const kept = () =>
    openChoices(s.dbPath)
      .of(s.project.id)
      .map(({ asked, click, kind, said }) => ({ asked, click, kind, said }));
  // What Ducky refuses is no decision.
  const other = { ...request, version: "0".repeat(version.length) };
  refused(await s.send(other), 409, /./);
  assert.deepEqual(kept(), []);
  const { status, body } = await s.send(request);
  assert.equal(status, 200, JSON.stringify(body));
  await s.send(request);
  assert.deepEqual(kept(), [
    {
      asked: "What has to change in this design?",
      ...{ click: false, kind: "design", said: text },
    },
  ]);
});
