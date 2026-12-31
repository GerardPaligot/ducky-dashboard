import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  addedIn,
  place,
  rulesWorld,
  still,
  withReturns,
  withRule,
  type RulesWorld,
} from "./learned-rules.fixture.ts";
import { idOf, look, rule, type Rule } from "./lessons.fixture.ts";

// A stronger version of a rule. Its numbers come from Ducky.
const change = (changes: string, more: Rule = {}): Rule => ({
  ...{ type: "add", how: "type", text: "A date without a zone is refused." },
  ...{ file: "src/dates.ts", changes, misses: "It reads only one folder." },
  ...more,
});

const removal = (changes: string): Rule => ({
  ...{ type: "remove", text: "Each date has a zone.", file: "src/a.ts" },
  ...{ reason: "It changed nothing, and no stronger way works.", changes },
});

const working = async (g: RulesWorld) =>
  assert.equal((await g.learn()).status, 200);

const takes = async (
  g: RulesWorld,
  rules: Rule[],
  followed: object[],
  more: object = {},
) => {
  const { body, status } = await g.ask({ rules, followed, ...more });
  assert.equal(status, 200, JSON.stringify(body));
  g.ends();
  return (await g.last())!.rules;
};

test("Each followed rule needs one entry, with words that are in the project", async (t) => {
  const { g, id } = await withRule(t);
  const late = g.work(4, { seen: 2 });
  g.threads.get(late[1])![0].fix = undefined;
  await working(g);
  const says = (...followed: object[]) => g.problems([], { followed });
  assert.match(
    (await says())[0],
    /^followed: The rule .* has no entry\. If .* ask Ducky for the rules again\./,
  );
  assert.deepEqual(await says(still(id), still(id)), [
    "followed.1.rule: This rule has two entries.",
  ]);
  assert.deepEqual(await says(still(id), still(crypto.randomUUID())), [
    "followed.1.rule: Ducky does not follow this rule.",
  ]);
  const at = (more: object) =>
    says(still(id, [], { place: { ...place, ...more } }));
  assert.match((await at({ text: "no such words" }))[0], /not in this file/);
  assert.match((await at({ file: "gone.ts" }))[0], /not in this file/);
  assert.match((await at({ text: "a zone" }))[0], /at least 3 words/);
  assert.match(
    (await at({ text: "ask sample@example.com about it" }))[0],
    /place\.text: It has an email address/,
  );
  assert.deepEqual(await says(still(id, [late[0], 999])), [
    `followed.0.comments: The comment 9990 is not in the list of Ducky.`,
  ]);
  assert.deepEqual(await says(still(id, [late[1]])), [
    `followed.0.comments: The comment ${idOf(late[1])} was not fixed.`,
  ]);
  assert.deepEqual(
    await says(still(id, [late[0]], { unsure: [idOf(late[0])] })),
    [`followed.0.unsure: The comment ${idOf(late[0])} is there twice.`],
  );
  assert.match(
    (await says({ rule: id, place, gone: true }))[0],
    /Give either `place` or `gone`/,
  );
  assert.deepEqual((await g.rules())[0].since.pulls, []);
  // The same words with other signs.
  await takes(
    g,
    [],
    [still(id, [], { place: { ...place, text: "EACH date, has a zone!" } })],
  );
  assert.equal((await g.rules())[0].file, place.file);
});

test("A rule is gone only when neither its last quote nor its accepted text is there", async (t) => {
  const { g, id } = await withRule(t, { file: "AGENTS.md" });
  g.change({ "AGENTS.md": "- Each date has a time zone.\n" });
  g.work(3);
  await working(g);
  const gone = [{ rule: id, gone: true }];
  // No look placed it yet.
  assert.deepEqual(await g.problems([], { followed: gone }), [
    "followed.0.gone: The rule is still in AGENTS.md. Quote it in `place`.",
  ]);
  await takes(g, [], [still(id)]);
  g.change({ "AGENTS.md": "Nothing.\n" });
  g.work(3);
  await working(g);
  // By the last quote.
  assert.match(
    (await g.problems([], { followed: gone }))[0],
    /still in src\/dates\.test\.ts/,
  );
  // Somebody changed the words by hand, so the rule goes on.
  g.change({ [place.file]: 'test("Dates need zones", () => check());\n' });
  const moved = { file: place.file, text: "dates need zones" };
  await takes(g, [], [still(id, [], { place: moved })]);
  assert.equal((await g.rules())[0].since.pulls.length, 6);
  // Then somebody removed it.
  g.change({ [place.file]: null });
  g.work(3);
  await working(g);
  await takes(g, [], gone);
  assert.equal((await g.rules())[0].state, "gone");
  assert.equal((await g.all()).followed![0].states.gone, 1);
  // Nobody follows it any more, and an entry about it changes nothing.
  g.work(3);
  await working(g);
  assert.equal((await g.reads()).followedRules, undefined);
  await takes(g, [], [still(id)]);
  assert.equal((await g.rules())[0].since.pulls.length, 6);
});

test("A comment about a rule gives no second one, and an unsure one counts nowhere", async (t) => {
  const { g, id } = await withRule(t);
  const late = g.work(6, { seen: 6 });
  await working(g);
  const [sure, unsure] = [late.slice(0, 1), late.slice(1, 3)];
  const followed = [still(id, sure, { unsure: unsure.map(idOf) })];
  const other = { text: "Never log a name." };
  assert.deepEqual(
    (await g.problems([rule(late.slice(0, 5), other)], { followed })).map((p) =>
      p.replace(id, "<id>"),
    ),
    [
      `rules.0.comments: The comment ${idOf(late[0])} is about the rule <id>. Change that rule with \`changes\`, or leave the comment out.`,
      ...unsure.map(
        (n) =>
          `rules.0.comments: You are not sure about the comment ${idOf(n)}. Leave it out.`,
      ),
    ],
  );
  // A change can have those of its rule, and never an unsure one.
  assert.deepEqual(
    await g.problems([change(id, { comments: late.slice(0, 2).map(idOf) })], {
      followed,
    }),
    [
      `rules.0.comments: You are not sure about the comment ${idOf(late[1])}. Leave it out.`,
      "rules.0.comments: The problem came back in 2 pull requests, and 3 are needed.",
    ],
  );
  await takes(g, [rule(late.slice(3), other)], followed);
  const [{ since }] = await g.rules();
  assert.deepEqual(
    since.comments.map((c) => c.pull),
    sure,
  );
  assert.equal(since.pulls.length, 6);
});

test("A rule that comes back needs a proposal, which Ducky completes", async (t) => {
  const { g, id, back, late } = await withReturns(t);
  const fresh = g.work(3, { seen: 3, use: "tester" });
  await working(g);
  const followed = [still(id, back)];
  const other = rule(fresh, { text: "Never log a name." });
  const needs = await g.problems([other], { followed });
  assert.match(
    needs[0],
    /^rules: The mistake of the rule .* came back in 3 of 10 pull requests, and 3 of 10 before\. Propose a change/,
  );
  for (const [sent, problem] of [
    [change(crypto.randomUUID()), /changes: The project has no followed rule/],
    [
      change(id, { replaces: { file: "a.md", text: "Old." } }),
      /replaces: Ducky adds/,
    ],
    [change(id, { misses: undefined }), /misses: Say what/],
    [change(id, { misses: "See ~/notes.md first." }), /misses: It has a path/],
    [{ ...other, misses: "One folder." }, /misses: Only a change/],
  ] as const)
    assert.match((await g.problems([sent], { followed }))[0], problem);
  assert.match(
    (await g.problems([change(id), removal(id)], { followed })).join("\n"),
    /rules\.1\.changes: An earlier proposal is about this rule already/,
  );
  // The change comes first, also when the agent sends it last.
  const rules = await takes(g, [other, change(id)], followed);
  const [first, second] = addedIn(rules);
  assert.equal(second.text, "Never log a name.");
  assert.deepEqual(
    first.comments,
    back.map((pull) => ({ id: idOf(pull), pull })),
  );
  assert.deepEqual(first.replaces, place);
  assert.deepEqual(first.today, {
    ...{ text: "Each date has a time zone.", file: place.file, how: "test" },
    quote: place.text,
    ...{ since: { count: 3, of: 10 }, before: { count: 3, of: 10 } },
  });
  assert.equal(first.changes, id);
  assert.deepEqual((await g.rules())[0].since.pulls, late);
});

test("Only a rule that is more than a text misses something, and no words of the owner are in it", async (t) => {
  const r = await withReturns(t, {
    ...{ how: "text", file: "AGENTS.md", why: "No test sees it." },
  });
  const { g, id, back } = r;
  const [said] = g.corrected("Please always read the clock of the server.");
  await working(g);
  const followed = [still(id, back)];
  const misses = "It has to read the clock of the server.";
  assert.deepEqual(
    (await g.problems([change(id, { misses })], { followed })).sort(),
    [
      "rules.0.misses: It copies words of the owner. Say it in your own words.",
      "rules.0.misses: The rule of today is only a text.",
    ],
  );
  assert.ok(said);
  await takes(g, [change(id, { misses: undefined })], followed);
});

test("A rule goes away only when its mistake comes as often as before", async (t) => {
  const g = await rulesWorld(t);
  // Four of ten before, and three of ten since.
  const early = g.work(10, { seen: 4 });
  const { rules } = await g.taught([rule(early.slice(0, 4))]);
  await g.accepts();
  const [{ id }] = rules;
  const late = g.work(10, { seen: 3 });
  await working(g);
  const followed = (n: number) => [still(id, late.slice(0, n))];
  assert.match(
    (await g.problems([removal(id)], { followed: followed(3) }))[0],
    /less often than before/,
  );
  // With two, it does not come back at all.
  assert.match(
    (await g.problems([removal(id)], { followed: followed(2) }))[0],
    /does not come back, so it stays/,
  );
  await takes(g, [], followed(2));
});

test("A rule that came back in earlier looks gets its proposal without a new comment", async (t) => {
  const { g, id } = await withRule(t);
  const first = g.work(8, { seen: 3 });
  await working(g);
  // Eight are too early.
  await takes(g, [], [still(id, first.slice(0, 3))]);
  const later = g.work(3, { seen: 3 });
  await working(g);
  const followed = [still(id)];
  assert.match((await g.problems([], { followed }))[0], /in 3 of 11 pull/);
  // Without its rule, it needs a proof like every other one.
  const alone = { ...change(id), changes: undefined, misses: undefined };
  assert.match(
    (
      await g.problems([{ ...alone, comments: [idOf(later[0])] }], { followed })
    ).join("\n"),
    /came back in 1 pull request, and 3 are needed/,
  );
  const [sent] = await takes(g, [change(id)], followed);
  assert.deepEqual(
    sent.comments!.map((c) => c.pull),
    first.slice(0, 3),
  );
});

test("An accepted change waits for its merge, and then follows from zero", async (t) => {
  const { g, id, back } = await withReturns(t);
  await working(g);
  await takes(g, [change(id)], [still(id, back)]);
  await g.decide(0, "accepted");
  const number = await g.opens();
  g.work(3);
  await working(g);
  const { followedRules } = await g.reads();
  assert.deepEqual(
    [followedRules[0].state, followedRules[0].changeWaits],
    ["back", true],
  );
  const followed = [still(id)];
  assert.match(
    (await g.problems([change(id)], { followed }))[0],
    /waits for its merge/,
  );
  // Nothing is asked for meanwhile.
  await takes(g, [], followed);
  // Closed without a merge, it is needed again.
  g.w.state.pullState = "CLOSED";
  g.work(3);
  await working(g);
  assert.match((await g.problems([], { followed }))[0], /Propose a change/);
  g.w.state.pullState = "MERGED";
  g.merges({
    "src/dates.ts": "type Zoned = string; // a date with its zone\n",
  });
  g.w.pass(5);
  const now = (await g.reads()).followedRules;
  assert.equal(now.length, 1);
  const [{ id: next, state, since }] = now;
  assert.notEqual(next, id);
  assert.deepEqual([state, since.of], ["early", 0]);
  const [one, old] = await g.rules();
  assert.deepEqual([one.id, one.pull, one.how], [next, number, "type"]);
  assert.equal(one.earlier!.text, "Each date has a time zone.");
  assert.equal(one.earlier!.since.comments.length, 3);
  assert.deepEqual([old.id, old.state], [id, "gone"]);
  // The agent still has the old one in its answer.
  const at = { file: "src/dates.ts", text: "a date with its zone" };
  await takes(g, [], [still(id), still(next, [], { place: at })]);
});

test("A merged removal ends the rule", async (t) => {
  const { g, id, back } = await withReturns(t);
  await working(g);
  const [sent] = await takes(g, [removal(id)], [still(id, back)]);
  // All of the accepted rule, and not only the few words that the agent quoted.
  assert.deepEqual(
    [sent.text, sent.today!.quote, sent.file],
    ["Each date has a time zone.", place.text, place.file],
  );
  assert.equal(sent.comments!.length, 3);
  await g.accepts({ [place.file]: null });
  await look(g.w, 6 * 60 + 1);
  assert.equal((await g.rules())[0].state, "gone");
});

for (const [name, sent] of [
  ["change", change],
  ["removal", removal],
] as const)
  test(`A refused ${name} comes back with twice as many comments, and nothing else about its rule`, async (t: TestContext) => {
    const { g, id, back } = await withReturns(t);
    await working(g);
    const [first] = await takes(g, [sent(id)], [still(id, back)]);
    await g.decide(0, "refused");
    await g.close();
    const more = g.work(5, { seen: 2 });
    await working(g);
    const two = [still(id, more.slice(0, 2))];
    assert.match(
      (await g.problems([change(id)], { followed: two }))[0],
      /The owner refused a change of this rule/,
    );
    // Five are fewer than six, and nobody has to propose something else.
    await takes(g, [], two);
    assert.equal(await g.kind(), "empty");
    // It takes one of the five places.
    const last = g.work(5, { seen: 5 });
    await working(g);
    const followed = [still(id, last.slice(0, 1))];
    const others = Array.from({ length: 5 }, (_, i) =>
      rule(last.slice(1, 4), { text: `Rule number ${i} of the names.` }),
    );
    assert.deepEqual(await g.problems(others, { followed }), [
      "rules: Ducky proposes 1 refused change again, so there are 4 places left. Keep the changes, then the most useful rules.",
    ]);
    const rules = await takes(g, others.slice(0, 4), followed);
    assert.equal(rules.length, 5);
    const [again] = rules;
    assert.deepEqual([again.id, again.again], [first.id, true]);
    assert.equal(again.comments!.length, 6);
    assert.deepEqual(again.today!.since, { count: 6, of: 20 });
    // Shown again after Apply, it is still refused as before.
    await g.decide(0, "accepted");
    for (const i of [1, 2, 3, 4]) await g.decide(i, "refused");
    await g.opens();
    g.w.state.pullState = "CLOSED";
    await look(g.w, 5);
    const lesson = (await g.last())!.id;
    const reopened = await g.send({ type: "reopen", id: lesson });
    assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
    await g.decide(0);
    await g.close();
    g.work(3);
    await working(g);
    const { refusedRules } = await g.reads();
    assert.ok(refusedRules.some((r: { id: string }) => r.id === first.id));
  });

test("A refused change of a rule that is too early stays away without a new comment", async (t) => {
  const { g, id } = await withRule(t);
  const first = g.work(3, { seen: 3 });
  await working(g);
  await takes(g, [], [still(id, first)]);
  const second = g.work(3, { seen: 3 });
  await working(g);
  const own = change(id, { comments: second.map(idOf) });
  const [sent] = await takes(g, [own], [still(id, second)]);
  // Those of the look before are about it too.
  assert.equal(sent.comments!.length, 6);
  await g.decide(0, "refused");
  await g.close();
  g.work(3);
  await working(g);
  await takes(g, [], [still(id)]);
  assert.equal((await g.rules())[0].state, "early");
  assert.equal(await g.kind(), "empty");
});

test("A refused removal stays away while its mistake comes less often than before", async (t) => {
  const { g, id, back } = await withReturns(t);
  await working(g);
  const [first] = await takes(g, [removal(id)], [still(id, back)]);
  await g.decide(0, "refused");
  await g.close();
  const more = g.work(40, { seen: 3 });
  await working(g);
  await takes(g, [], [still(id, more.slice(0, 3))]);
  assert.equal((await g.rules())[0].state, "less");
  assert.equal(await g.kind(), "empty");
  // It comes back often again.
  const last = g.work(20, { seen: 20 });
  await working(g);
  const [again] = await takes(g, [], [still(id, last)]);
  assert.deepEqual([again.id, again.again], [first.id, true]);
});

test("A refused change goes with its rule, without a word", async (t) => {
  const { g, id, back } = await withReturns(t);
  await working(g);
  await takes(g, [change(id)], [still(id, back)]);
  await g.decide(0, "refused");
  await g.close();
  g.change({ [place.file]: null });
  g.work(5, { seen: 5 });
  await working(g);
  await takes(g, [], [{ rule: id, gone: true }]);
  assert.equal(await g.kind(), "empty");
  g.work(3);
  await working(g);
  assert.deepEqual((await g.reads()).refusedRules, []);
});
