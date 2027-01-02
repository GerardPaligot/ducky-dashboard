import "../../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { refuses, terminal, twice } from "../../command/flow.fixture.ts";
import { setupAnswer } from "../../shared/schema/setup.ts";
import { tested } from "../bug-tests.fixture.ts";
import { garden, goal } from "../compass.fixture.ts";
import { rule, start } from "../lessons.fixture.ts";
import { known } from "../lost.fixture.ts";

const reader = (w: Parameters<typeof terminal>[0]) => {
  const { act, ducky } = terminal(w);
  const rows = async (title: string) => {
    const shown = setupAnswer.parse(
      JSON.parse(await ducky("learned", "--json")),
    );
    return shown.sections.find((s) => s.title === title)?.rows ?? [];
  };
  // The first words of `change`, as somebody types them.
  const wordsOf = (change = "") =>
    change
      .split(", or ")[0]
      .replace(/^ducky /, "")
      .split(" ");
  return { act, rows, wordsOf };
};

test("A proposed rule has the command that approves it", async (t) => {
  const l = await start(t);
  await l.taught([rule([101, 102, 103])]);
  const { act, rows, wordsOf } = reader(l.w);
  const [proposed, ...more] = await rows("Proposed rules");
  assert.deepEqual(more, []);
  await known(l.w)(act, ...wordsOf(proposed.change));
  assert.equal((await l.last())!.rules[0].answer, "accepted");
  assert.deepEqual(await rows("Proposed rules"), []);
  const [accepted] = await rows("Accepted rules");
  assert.deepEqual(
    [accepted.key, accepted.name],
    [proposed.key, proposed.name],
  );
  assert.match(String(accepted.value), /not written yet/);
  assert.equal((await l.w.post("launch", await l.apply())).status, 200);
  const [applied] = await rows("Accepted rules");
  assert.match(String(applied.value), /an agent got it/);
  for (const name of ["star", "weekly"])
    await refuses(act, ["do", name, "maybe"], /not allowed\. Allowed: on, off/);
});

test("A proposed goal has the command that decides about it", async (t) => {
  const g = await garden(t);
  const { goals } = await g.proposed({ goals: [goal("Small app")] });
  const { act, rows } = reader(g);
  const [line] = await rows("Proposed principles and goals");
  assert.equal(line.key, goals[0].id);
  const words = line.change!.replace("<answer>", "refused").split(" ");
  await twice(act, ...words.slice(1));
  assert.deepEqual(await rows("Proposed principles and goals"), []);
});

test("A reviewer is tested on known bugs, and its change is dropped", async (t) => {
  const b = await tested(t);
  const { act, rows, wordsOf } = reader(b.w);
  const surely = known(b.w);
  const [writer, reviewer] = b.w.bots.map((bot) => bot.name);
  const change = { change: { instructions: "Look at the dates." } };
  const input = async () => Buffer.from(JSON.stringify(change));
  const begin = ["do", "bug-test-start"];
  await refuses(act, [...begin, writer], /Only a bot that reviews/);
  assert.deepEqual(await rows("Known bugs"), []);
  const { result, shown } = await surely(
    terminal(b.w, { input }).act,
    ...[...begin, reviewer, "1", "--stdin"],
  );
  assert.equal(result.ids.test, b.test().id);
  assert.equal(b.test().versions[1].instructions, "Look at the dates.");
  assert.match(shown.lines.join(" "), /2 reviews and up to 1 comparison /);
  assert.match(shown.warnings.join(" "), /cost/);
  await refuses(act, [...begin, reviewer], /already runs/);
  assert.match(String((await rows("Bug tests"))[0].change), /bug-test-stop$/);

  await b.finish();
  const [ended] = await rows("Bug tests");
  assert.match(String(ended.value), /Before: 1 of 1 known bug, 1 other/);
  const [other] = await rows("Other findings of the bug tests");
  const marked = await act(...wordsOf(other.change));
  assert.equal(marked.text, "It counts as a real bug.\n");
  const [again] = await rows("Other findings of the bug tests");
  assert.match(again.change!, /off$/);
  const [bug] = await rows("Known bugs");
  await act(...wordsOf(bug.change));
  const now = (await rows("Known bugs")).find((r) => r.key === bug.key)!;
  assert.equal(now.value, "taken out");
  await refuses(act, ["do", "bug-test-bug", "none", "off"], /one known bug/);
  await surely(act, ...wordsOf(ended.change));
  assert.ok(b.test().dropped);
  assert.equal((await rows("Bug tests"))[0].change, undefined);
});

test("The test that runs is stopped", async (t) => {
  const b = await tested(t);
  await b.begin();
  const { shown } = await known(b.w)(
    ...([terminal(b.w).act, "do", "bug-test-stop"] as const),
  );
  assert.match(shown.lines[0], /agents stop/);
  assert.equal(b.test().state.kind, "stopped");
});
