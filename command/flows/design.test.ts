import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { approving } from "../../server/designs.fixture.ts";
import { answer, asks, setAnswerer } from "../../server/unblock.fixture.ts";
import { taskId } from "../../server/workflows.fixture.ts";
import { flow } from "../flow.fixture.ts";

test("A designer asks something, its design goes back once, and the approval starts the code", async (t) => {
  const s = await approving(t);
  await setAnswerer(s, "lead");
  const mine = { type: "approving", sourceId: s.root, by: "you" };
  assert.equal((await s.post("workflows", mine)).status, 200);
  const f = await flow(s, taskId);
  const { ids } = await f.step(
    ...["start", "1", "--bot", s.bots[0].name],
    ...["--design", s.designer.name],
  );
  assert.equal(s.state.started[0].requestId, ids.launch);
  const { assignments } = await s.read();
  s.ids = { design: ids.launch, build: "" };
  s.tree = assignments!.find((a) => a.requestId === ids.launch)!.workspaceId!;

  // The Chief of Staff leaves the question to the owner.
  s.state.answers[s.agent(ids.launch)] = "Can the app forget the old photos?";
  s.rest();
  s.pass(3);
  await f.after(() => s.look());
  await f.after(() => answer(s, asks));
  assert.ok((await f.state()).needsYou);
  const { text } = await f.act("answer", "1");
  assert.match(text, /forget the old photos/);
  await f.step("answer", "1", "Keep them for a year.");
  await f.after(() => s.look());
  assert.match(s.said(0)!, /> Keep them for a year\./);

  await f.after(() => s.redraw("# Plan\n\nKeep it small.\n"));
  assert.ok((await f.state()).needsYou);
  const back = await f.act("refuse", "1");
  assert.match(back.text, /Write what .* must change/);
  await f.step("refuse", "1", "Use one table.");
  assert.match(s.said(-1)!, /Use one table\./);
  assert.ok(!(await f.state()).needsYou);
  const early = await f.act("approve", "1");
  assert.equal(early.code, 1, early.text);
  assert.equal(s.builds().length, 0);

  // The owner can print the design before the approval.
  await f.after(() => s.redraw("# Plan\n\nOne table.\n"));
  const shown = await f.act("approve", "1", "--prompts");
  assert.match(shown.text, /\nOne table\./);
  await f.step("approve", "1");
  s.ids.build = (await s.one()).builder.requestId;
  assert.equal(s.builds().length, 1);
  assert.ok(!(await f.state()).needsYou);
});
