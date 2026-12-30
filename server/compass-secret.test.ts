import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPath } from "../shared/final.ts";
import { lessonPath } from "../shared/lessons.ts";
import { asIs } from "./choices.ts";
import { garden, many, principlesText } from "./compass.fixture.ts";
import {
  answer,
  ask,
  checkers,
  keyOf,
  mergeable,
  question,
  setMerger,
} from "./final.fixture.ts";
import { openChoices } from "./storage/choices.ts";
import { automatic, lead, thread } from "./workflows.fixture.ts";

test("What Ducky keeps aside is in no prompt, message or answer before a test", async (t) => {
  const g = await garden(t, { ...automatic, review: undefined, final: lead });
  g.files({ "docs/principles.md": principlesText });
  await setMerger(g, "lead");
  // A real decision of the owner, in work that then ends.
  const first = await g.launch(g.approved());
  await g.observe();
  g.write(first);
  g.openPull(first, mergeable);
  await g.observe();
  await answer(g, { ...question, question: "Is saffron fine?" });
  await g.observe();
  const [run] = (await g.read()).workflows!.runs;
  const sent = await g.post("workflows", {
    ...{ type: "reply", id: run.id, check: run.checks![0].requestId },
    text: "Only turquoise rows.",
  });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const store = openChoices(g.dbPath);
  g.end(g.agent(first.requestId));
  g.state.pullState = "MERGED";
  await g.observe();
  const words = (i: number) => ({
    ...{ asked: `Is ochre${i} fine?`, said: `Never vermilion${i}.` },
  });
  g.decided([
    ...many(18).map((d, i) => ({ ...d, ...words(i) })),
    {
      ...{ id: "check:m:merged", asked: "Is ochre18 fine?" },
      ...{ said: asIs.merge, click: true },
    },
    {
      ...{ id: "design:n:approved", kind: "design" as const, click: true },
      ...{ asked: "Is ochre19 fine?", said: asIs.approve },
    },
  ]);
  assert.equal((await g.propose()).status, 200);
  const all = store.of(g.projectId);
  assert.ok(
    all.some((c) => c.said.includes("turquoise")),
    "The real one",
  );
  const kept = all.filter((c) => c.use === "kept");
  assert.ok(kept.length >= 5);
  // Those are also corrections for the one that learns.
  assert.ok(kept.some((c) => !c.click));
  const secrets = kept.flatMap(({ asked, click, said }) => [
    /\w+(?= fine)/.exec(asked)![0],
    ...(click ? [] : [/(vermilion\d+|turquoise)/.exec(said)![0]]),
  ]);
  const seen: string[] = [];
  const read = async (key: string, path?: string) =>
    seen.push(JSON.stringify(await ask(g, undefined, key, path)));
  const before = {
    asked: g.state.asked.length,
    talks: g.state.talks.length,
  };
  // The proposer.
  seen.push(JSON.stringify(await g.askAs()));
  // The one that learns from the reviews.
  const at = new Date().toISOString();
  g.services.readMergedTimes = async () =>
    [90, 91, 92, 93].map((number) => ({ number, mergedAt: at }));
  g.services.readFindings = async () => ({
    head: "",
    threads: [
      {
        ...{ ...thread(1), at, resolved: true, answered: true, robot: true },
        fix: "abcdefa",
      },
    ],
  });
  const learned = await g.post("lessons", {
    ...{ type: "learn", projectId: g.projectId },
  });
  assert.equal(learned.status, 200, JSON.stringify(learned.body));
  const learner = g.state.started.at(-1)!.prompt;
  assert.ok(learner.includes(lessonPath));
  await read(keyOf(learner), lessonPath);
  assert.match(seen.at(-1)!, /"corrections":\[\{[^\]]*Never vermilion/);
  // Another task, with its conversation and its final check.
  Object.assign(g.state, { pull: undefined, pullState: "OPEN" });
  const second = await g.launch(g.approved({ taskId: "example/app#2" }));
  await g.observe();
  g.write(second);
  g.openPull(second, { ...mergeable, number: 8 });
  await g.observe();
  assert.ok(g.state.asked.length > before.asked);
  await read(keyOf(checkers(g).at(-1)!.prompt), checkPath);
  seen.push(
    ...g.state.started.map((s) => s.prompt),
    ...g.state.sent.map((s) => s.prompt),
    ...g.state.asked.slice(before.asked).map((s) => s.prompt),
    ...g.state.talks.slice(before.talks).map((s) => s.prompt),
  );
  const has = (word: string) =>
    seen.some((text) => new RegExp(`\\b${word}\\b`).test(text));
  // The text to the author of the first work went out when the owner wrote it.
  for (const word of secrets.filter((s) => s !== "turquoise"))
    assert.ok(!has(word), word);
  // The others are there, so this test would see one.
  const [open] = store.of(g.projectId).filter((c) => c.use === "given");
  assert.ok(has(/\w+(?= fine)/.exec(open.asked)![0]));

  // Only the first agent of the test reads them.
  g.end(g.agent(g.compassAgents()[0].requestId));
  await g.askAs({ principles: [], goals: [], questions: [] });
  const test = { type: "test", projectId: g.projectId } as const;
  assert.equal((await g.sendCompass(test)).status, 200);
  const told = JSON.stringify((await g.askAs()).body);
  for (const word of secrets) assert.match(told, new RegExp(`\\b${word}\\b`));
  store.close();
});
