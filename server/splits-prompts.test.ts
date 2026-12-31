import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { kept, textOf } from "../shared/splits.ts";
import {
  architect,
  found,
  goal,
  part,
  proposal,
  splitWorld,
  type SplitWorld,
} from "./splits.fixture.ts";
import { splitPath } from "../shared/splitting.ts";
import { aloneWorld } from "./alone.fixture.ts";
import { ask, keyOf } from "./final.fixture.ts";
import { uuid } from "./workflows.fixture.ts";

// Every text of a part has the same words: the saved work, its builder, its designer and each
// reviewer. The text of a prompt is quoted.
function check(s: SplitWorld) {
  const split = s.stored();
  const free = split.parts.filter((p) =>
    ["waiting", "stopped"].includes(p.state.kind),
  );
  assert.ok(free.length);
  for (const one of free) {
    const text = textOf(split, one);
    const lines = text.split("\n").filter(Boolean);
    const { designer, prompt, workflow } = one.launch;
    const prompts = [
      prompt,
      ...(designer ? [designer.prompt] : []),
      ...(workflow?.review ?? []).map((r) => r.prompt),
    ];
    for (const given of prompts)
      for (const line of lines) assert.ok(given.includes(line), line);
    if (split.state.kind === "running")
      assert.equal(s.works().find((x) => x.id === one.taskId)!.text, text);
    for (const other of kept(split.parts))
      if (other !== one)
        assert.ok(text.includes(`${other.title}: ${other.goal}`));
    for (const left of split.parts.filter((p) => p.state.kind === "left"))
      for (const given of [text, ...prompts])
        assert.ok(!given.includes(left.title), left.title);
  }
  return free.map((p) => p.launch);
}

test("Each agent of a part has its whole text, also after each change", async (t) => {
  const s = await splitWorld(t, {
    settings: { on: true, review: [uuid(2)] },
  });
  await s.ok("workflows", {
    ...{ type: "save", workflow: { ...s.w.workflow, design: architect } },
  });
  await s.proposes();
  const [first] = check(s);
  assert.equal(first.workflow!.review!.length, 1);
  assert.match(first.prompt, new RegExp(goal));
  // A part has no design, and says why.
  assert.match(first.undesigned!, /A part of a split has no design/);

  const keys = (await s.shown()).parts.map((p) => p.key);
  await s.clicks({ type: "goal", goal: "Another goal of the whole task." });
  check(s);
  await s.clicks({
    ...{ type: "edit", key: keys[1], design: true },
    ...part(2, { title: "Renamed", goal: "A new goal." }),
  });
  const changed = check(s);
  assert.equal(changed[1].designer!.bot!.id, architect);
  assert.equal(changed[0].requestId, first.requestId);
  await s.clicks({ type: "move", key: keys[2], to: "up" });
  check(s);
  await s.clicks({ type: "approve" });
  check(s);

  const { launchId } = await s.part(1);
  s.w.end(s.w.agent(launchId), { status: "failed" });
  s.w.pass(5);
  await s.look();
  assert.equal((await s.solve("leave", launchId)).status, 200);
  check(s);
  await s.look();
  const started = s.w.state.started.at(-1)!;
  assert.doesNotMatch(started.prompt, /Part 1/);
});

test("No part names the whole task as fixed", async (t) => {
  const s = await splitWorld(t, {
    settings: { on: true, review: undefined, openPR: true },
  });
  await s.runs(proposal());
  const { launch } = s.stored().parts[0];
  const texts = JSON.stringify(launch);
  assert.doesNotMatch(texts, /Fixes/);
  assert.match(texts, /Part of #1/);
});

test("The two agents read the text of a task that Ducky holds, and do not implement it", async (t) => {
  const w = await aloneWorld(t);
  const bots = (["assistant", "architect"] as const).map((kind, i) => ({
    ...{ ...w.bots[0], id: uuid(41 + i), kind, name: kind },
  }));
  assert.equal((await w.post("bots", { type: "save", bots })).status, 200);
  const id = "work:" + crypto.randomUUID();
  const text =
    "Add a page with the words.\n\n## Success criteria\n\n- It is fast.";
  await w.post("written", {
    ...{ id, projectId: w.project.id, title: "Count the words", text },
  });
  w.tasks.push({ id, title: "Count the words", text, url: "" } as never);
  const start = { type: "start", launch: w.approved({ taskId: id }) };
  const { body, status } = await w.post("splits", start);
  assert.equal(status, 200, JSON.stringify(body));
  const asks = async (answer?: object) => {
    await w.observe();
    const { prompt, requestId } = w.state.started.at(-1)!;
    assert.match(prompt, /> Add a page with the words\./);
    assert.doesNotMatch(prompt, /Implement this task/);
    const { body, status } = await ask(w, answer, keyOf(prompt), splitPath);
    assert.equal(status, 200, JSON.stringify(body));
    if (answer) w.end(w.agent(requestId));
    return body;
  };
  const given = await asks();
  assert.equal(given.task.text, text);
  assert.deepEqual(given.criteria, [{ n: 1, text: "It is fast." }]);
  await asks(found);
  await asks({ answer: "split", goal, parts: [part(1), part(1)] });
  assert.equal(w.state.started.length, 2);
  // The sub tasks are in no list, and their agents still read them.
  const { splits, tasks } = await w.read();
  const { id: splitId, version } = splits![0];
  const click = { type: "approve", id: splitId, version };
  assert.equal((await w.post("splits", click)).status, 200);
  await w.observe();
  const now = await w.read();
  const [first, second] = now.splits![0].parts;
  assert.match(w.state.started.at(-1)!.prompt, /Goal 1 is true\./);
  // The page only has it as the task of an agent.
  const known = [...tasks.map((x) => x.id), first.taskId];
  assert.ok(now.tasks.every((x) => known.includes(x.id)));
  assert.ok(second.taskId);
  const detail = await w.services.readTaskDetail(second.taskId, "");
  assert.match(detail.text!, /Goal 1 is true\./);
});
