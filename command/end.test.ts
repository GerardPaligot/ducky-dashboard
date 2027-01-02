import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { aloneWorld } from "../server/alone.fixture.ts";
import { strangersIn } from "../server/strangers.fixture.ts";
import {
  answer as answerBlocked,
  asks,
  leftNothing,
} from "../server/unblock.fixture.ts";
import { refuses, shown, terminal, twice } from "./flow.fixture.ts";

test("do nothing-left asks for a new check, unless somebody from outside wrote there", async (t) => {
  const l = await leftNothing(t);
  const { w } = l;
  await answerBlocked(w, asks);
  await l.look();
  const number = (await l.task()).taskId!.split("#")[1];
  const strangers = strangersIn(w);
  await shown(w);
  const { act } = terminal(w);
  strangers.at = [(await l.task()).pull!.number];
  await refuses(
    act,
    ["do", "nothing-left", number],
    /only a click on the page/,
  );
  strangers.at = [];
  const before = (await l.task()).checks!.length;
  await twice(act, "do", "nothing-left", number);
  await refuses(act, ["do", "nothing-left", number], /waits for that/);
  await l.look();
  assert.equal((await l.task()).checks!.length, before + 1);
});

for (const action of ["work-done", "written-done"])
  test(`do ${action} ends work without a pull request`, async (t) => {
    const w = await aloneWorld(t);
    const one = await w.start();
    await one.writes();
    await one.commits();
    await shown(w);
    const { act } = terminal(w);
    await refuses(act, ["complete", one.id], /Use ducky do written-done/);
    await refuses(act, ["merge", one.id], /no open pull request/);
    await twice(act, "do", action, one.id);
    assert.equal((await one.task()).local!.done!.by, "you");
    await refuses(act, ["do", action, one.id], /done already/);
  });
