import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { refuses, shown, terminal, twice } from "../command/flow.fixture.ts";
import { judging } from "./completions.fixture.ts";
import { answer, checking, question, written } from "./final.fixture.ts";
import { confirm, outsideIn } from "./outside.fixture.ts";
import { strangersIn } from "./strangers.fixture.ts";
import { taskId } from "./workflows.fixture.ts";

// A bot can read a text of a stranger, then call the command. So the command ends no work with
// such a text. Where a text can be is in `services/github/writers.test.ts`, and which pull
// requests belong to a task in `work-pulls.quick.test.ts`.

const issue = "example/app#9";

test("The command merges nothing with a text from outside, also when it comes at the last moment", async (t) => {
  const w = await written(t, { by: "you", pull: { taskIds: [taskId] } });
  w.state.listed = true;
  w.state.openPulls = [w.state.pull!];
  const strangers = strangersIn(w);
  const facts = w.services.readMergeFacts;
  w.services.readMergeFacts = async (...asked) => ({
    ...(await facts(...asked)),
    closes: [{ id: issue, title: "Another issue", open: true }],
  });
  await shown(w);
  const { act } = terminal(w);
  const propose = async () => {
    const { code, text } = await act("merge", "1", "--json");
    assert.equal(code, 0, text);
    return JSON.parse(text).code as string;
  };
  const page = async (text: RegExp, ...more: string[]) => {
    const answer = await act("merge", "1", "--json", ...more);
    const { link, says, state } = JSON.parse(answer.text);
    assert.deepEqual([answer.code, state], [1, "page"], answer.text);
    assert.match(says, text);
    assert.ok(link.startsWith(w.page().origin + "/#projects/"), link);
  };

  for (const [at, text] of [
    [taskId, /wrote a part of example\/app#1/],
    [issue, /wrote a part of example\/app#9/],
    [7, /wrote a part of the pull request #7/],
  ] as const) {
    strangers.at = [at];
    await page(text);
  }

  // The owner can confirm a text for an agent, and that is not enough here.
  const texts = outsideIn(w);
  assert.equal((await confirm(w, taskId)).status, 200);
  strangers.at = [taskId];
  await page(/wrote a part of example\/app#1/);
  texts.all = "inside";

  // It comes after the code.
  strangers.at = [];
  // Another pull request of the same work has it.
  strangers.linked = ["https://github.com/example/app/pull/3"];
  strangers.at = [3];
  await page(/wrote a part of the pull request #3/);
  strangers.at = [];
  const both = await propose();
  strangers.looks = [];
  strangers.looked = () => {
    if (strangers.looks.filter((look) => look === 3).length === 2)
      strangers.at = [3];
  };
  await page(/#3/, "--confirm", both);
  Object.assign(strangers, { looked: undefined, linked: [], at: [] });

  const code = await propose();
  strangers.at = [7];
  await page(/#7/, "--confirm", code);
  strangers.at = [];
  await page(/#7/, "--confirm", code);

  // It comes after the second draft, during the last look of the merge.
  const last = await propose();
  strangers.looks = [];
  strangers.looked = () => {
    if (strangers.looks.filter((look) => look === 7).length === 2)
      strangers.at = [7];
  };
  await page(/#7/, "--confirm", last);
  assert.equal(strangers.looks.filter((look) => look === 7).length, 2);
  assert.deepEqual(w.state.merges, []);

  // Without it, two confirmations at once merge once.
  strangers.looked = undefined;
  strangers.at = [];
  const good = await propose();
  const answers = await Promise.all(
    [1, 2].map(() => act("merge", "1", "--json", "--confirm", good)),
  );
  assert.equal(answers[0].code, 0, answers[0].text);
  assert.deepEqual(answers[0], answers[1]);
  assert.equal(w.state.merges.length, 1);
});

test("The command sends nothing that can lead to a merge with a text from outside", async (t) => {
  const w = await checking(t);
  await answer(w, question);
  await w.observe();
  const strangers = strangersIn(w);
  await shown(w);
  const { act } = terminal(w);
  const run = await w.run();
  for (const args of [
    ["check", "1"],
    ["check", "1", "It is fine."],
    ["message", "1", "It is fine."],
  ]) {
    strangers.at = [];
    const { code } = JSON.parse((await act(...args, "--json")).text);
    strangers.at = [7];
    for (const more of [[], ["--confirm", code]])
      await refuses(act, [...args, ...more], /#7.*only a click on the page/);
  }
  assert.deepEqual((await w.run()).checks, run.checks);
  assert.deepEqual([w.state.sent, w.state.merges], [[], []]);
});

test("The command completes no task with a text from outside on its merged pull request", async (t) => {
  const e = await judging(t);
  const strangers = strangersIn(e);
  await e.judge({
    ...{ answer: "ask", because: "cost", question: "Is this enough?" },
    ...{ reason: "One tab was not read.", recommend: { do: "complete" } },
  });
  await e.look();
  await shown(e);
  const { act } = terminal(e);
  strangers.linked = ["https://github.com/example/app/pull/3"];
  for (const at of [3, taskId]) {
    strangers.at = [at];
    const { code, text } = await act("complete", "1", "--json");
    assert.deepEqual([code, JSON.parse(text).state], [1, "page"], text);
  }
  strangers.at = [];
  // GitHub does not say what it links.
  const { linkedPulls } = e.services;
  e.services.linkedPulls = async () => {
    throw Error("private");
  };
  await refuses(act, ["complete", "1"], /could not read every pull request/);
  e.services.linkedPulls = linkedPulls;
  assert.deepEqual(e.hub.writes, []);

  const { shown: seen } = await twice(act, "complete", "1", "It is done.");
  assert.ok(seen.lines.includes("Ducky comments there: It is done."));
  await e.look();
  assert.deepEqual(e.hub.writes, [`comment ${taskId}`, `close ${taskId}`]);
  await refuses(act, ["complete", "1"], /./);
});
