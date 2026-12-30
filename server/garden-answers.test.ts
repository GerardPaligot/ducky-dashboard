import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanup, enforced, gardener, places } from "./garden.fixture.ts";

const title = "A private plan for orchids";

test("An empty answer ends the look, and keeps the time of what it read", async (t) => {
  const g = await gardener(t);
  await g.look();
  assert.deepEqual((await g.askGardener({ cleanups: [] })).body, {
    ...{ taken: true, cleanups: 0 },
  });
  const first = await g.last();
  assert.equal(first.state.kind, "empty");
  // Nothing was merged, so nothing is skipped later.
  assert.equal(first.read, "1970-01-01T00:00:00Z");
  g.end(g.agent(g.gardeners()[0].requestId));
  g.merge(2);
  await g.look();
  await g.askGardener({ cleanups: [] });
  const { read } = await g.last();
  assert.equal(read, g.pulls[1].mergedAt);
  g.end(g.agent(g.gardeners()[1].requestId));
  g.pass(60);
  await g.look();
  await g.askGardener({ cleanups: [] });
  assert.equal((await g.last()).read, read);
});

test("Ducky counts the places, and refuses more than three cleanups", async (t) => {
  const g = await gardener(t);
  await g.look();
  const titles = ["Water once", "Sun light", "Pot size", "Soil kind"];
  const [too] = await g.refusals(titles.map((name) => cleanup(name)));
  assert.match(too, /^cleanups: /);
  const { body } = await g.askGardener({
    cleanups: [cleanup("Water once"), enforced("Sun light")],
  });
  assert.deepEqual(body, { taken: true, cleanups: 2 });
  const { cleanups } = await g.shown();
  assert.deepEqual(
    cleanups.map((c) => [c.title, c.places.length, c.state.kind]),
    [
      ["Water once", 3, "proposed"],
      ["Sun light", 1, "proposed"],
    ],
  );
  assert.equal((await g.last()).state.kind, "proposed");
});

test("A place has to be in the commit, and is there once", async (t) => {
  const g = await gardener(t);
  await g.look();
  const [leaf] = places(1);
  const at = (list: object[]) =>
    g.refusals([cleanup("Water once", { places: list })]);
  assert.deepEqual(await at([{ file: "src/gone.ts" }]), [
    "cleanups.0.places.0: This file is not in the commit of the look.",
  ]);
  assert.deepEqual(await at([leaf, leaf]), [
    "cleanups.0.places.1: This place is there twice.",
  ]);
  // Two lines of one file are two places.
  const { status } = await g.askGardener({
    cleanups: [
      cleanup("Water once", {
        places: [
          { ...leaf, line: 1 },
          { ...leaf, line: 9 },
        ],
      }),
    ],
  });
  assert.equal(status, 200);
});

test("A private title is refused in each text of a cleanup", async (t) => {
  const g = await gardener(t);
  g.inAsana(title);
  await g.look();
  const rule = { how: "text", text: "Water once.", file: "AGENTS.md" };
  const why = "Only a person sees it.";
  const replaces = { file: "docs/water.md", text: "Water a lot." };
  const bad: [string, object][] = [
    ["title", cleanup(title)],
    ...["wrong", "what", "gain", "risk"].map((field): [string, object] => [
      field,
      cleanup("Water once", { [field]: `It has ${title} in it.` }),
    ]),
    [
      "rule.text",
      cleanup("Water once", { rule: { ...rule, why, text: title } }),
    ],
    [
      "rule.file",
      cleanup("Water once", { rule: { ...rule, why, file: title } }),
    ],
    ["rule.why", cleanup("Water once", { rule: { ...rule, why: title } })],
    [
      "rule.replaces.file",
      cleanup("Water once", {
        rule: { ...rule, why, replaces: { ...replaces, file: title } },
      }),
    ],
    [
      "rule.replaces.text",
      cleanup("Water once", {
        rule: { ...rule, why, replaces: { ...replaces, text: title } },
      }),
    ],
    [
      "enforced.name",
      enforced("Sun", { enforced: { how: "type", name: title, proof: "TS1" } }),
    ],
    [
      "enforced.proof",
      enforced("Sun", { enforced: { how: "type", name: "tsc", proof: title } }),
    ],
  ];
  for (const [field, value] of bad) {
    const said = await g.refusals([value as Record<string, unknown>]);
    assert.equal(said.length, 1, said.join("\n"));
    assert.ok(said[0].startsWith(`cleanups.0.${field}: It has `), said[0]);
    // Ducky does not repeat it.
    assert.ok(!said[0].includes(title));
  }
  assert.equal((await g.last()).state.kind, "working");
});

test("Titles or files that Ducky cannot read stop the answer, and the agent can send it again", async (t) => {
  const g = await gardener(t);
  await g.look();
  const { filesAt } = g.services.git;
  g.services.git.filesAt = async () => {
    throw Error("private");
  };
  const sent = { cleanups: [cleanup("Water once")] };
  const blind = await g.askGardener(sent);
  assert.equal(blind.status, 502);
  assert.doesNotMatch(blind.body.error, /private/);
  g.services.git.filesAt = filesAt;
  assert.equal((await g.askGardener(sent)).status, 200);
});

test("What something enforces needs a proof, and every other cleanup a rule", async (t) => {
  const g = await gardener(t);
  await g.look();
  const problem = async (value: Record<string, unknown>) =>
    (await g.refusals([value])).join("\n");
  assert.match(
    await problem(enforced("Sun", { enforced: undefined })),
    /cleanups\.0\.enforced/,
  );
  assert.match(
    await problem(enforced("Sun", { enforced: { how: "type", name: "tsc" } })),
    /enforced\.proof/,
  );
  assert.match(
    await problem(cleanup("Water once", { rule: undefined })),
    /cleanups\.0\.rule/,
  );
  const text = { how: "text", text: "Water once.", file: "AGENTS.md" };
  assert.match(
    await problem(cleanup("Water once", { rule: text })),
    /rule\.why: Say why/,
  );
});

test("A refused cleanup comes back only with twice as many places", async (t) => {
  const g = await gardener(t);
  const [first] = await g.found([cleanup("Water once")]);
  const { id } = first;
  const refuse = { type: "refuse", id, refused: true } as const;
  assert.equal((await g.sendGarden(refuse)).status, 200);
  await g.look();
  const [read] = (await g.askGardener()).body.refused;
  assert.deepEqual([read.id, read.title, read.places], [id, "Water once", 3]);
  assert.match(
    (await g.refusals([cleanup("water ONCE")]))[0],
    new RegExp(`The owner refused this cleanup.*${id}`),
  );
  const again = (count: number) => ({ again: [{ id, places: places(count) }] });
  assert.deepEqual(await g.refusals([], again(5)), [
    "again.0.places: It has 5 places, and 6 are needed after the refusal.",
  ]);
  assert.match(
    (
      await g.refusals([], {
        again: [{ id: crypto.randomUUID(), places: places(6) }],
      })
    )[0],
    /No refused cleanup/,
  );
  const [same] = again(6).again;
  assert.deepEqual(await g.refusals([], { again: [same, same] }), [
    "again.1.id: This cleanup is there twice.",
  ]);
  const secret = `src/ghp_${"a1B2".repeat(9)}.ts`;
  const leak = { ...same, places: [...places(5), { file: secret }] };
  const [, hidden] = await g.refusals([], { again: [leak] });
  assert.match(
    hidden,
    /^again\.0\.places\.5\.file: It has something that looks like a secret/,
  );
  const others = ["Sun light", "Pot size", "Soil kind"].map((n) => cleanup(n));
  assert.match((await g.refusals(others, again(6)))[0], /3 cleanups at most/);
  const { body } = await g.askGardener({
    ...{ cleanups: others.slice(1), ...again(6) },
  });
  assert.equal(body.cleanups, 3);
  const back = (await g.shown()).cleanups.find((c) => c.id === id)!;
  assert.equal(back.again, true);
  assert.equal(back.places.length, 6);
  assert.equal(back.refused, undefined);
  assert.equal(back.state.kind, "proposed");
});

test("A refused cleanup with very many places comes back with all that an answer can hold", async (t) => {
  const g = await gardener(t);
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      ...{ file: "AGENTS.md", line: i + 1 },
    }));
  const [{ id }] = await g.found([
    cleanup("Water once", { places: many(101) }),
  ]);
  await g.sendGarden({ type: "refuse", id, refused: true });
  await g.look();
  const again = (count: number) => ({ again: [{ id, places: many(count) }] });
  assert.match((await g.refusals([], again(199)))[0], /200 are needed/);
  const { body } = await g.askGardener({ cleanups: [], ...again(200) });
  assert.equal(body.cleanups, 1);
});

test("Two cleanups with the same words, or one that the owner accepted, are refused", async (t) => {
  const g = await gardener(t);
  const [first] = await g.found([cleanup("Water once")]);
  const request = await g.accepting(first.id);
  assert.equal((await g.post("launch", request)).status, 200);
  g.write(request);
  g.openPull(request);
  await g.observe();
  assert.equal((await g.look()).status, 200);
  assert.deepEqual((await g.askGardener()).body.already, ["Water once"]);
  assert.deepEqual(
    await g.refusals([cleanup("Water, once!"), cleanup("Sun"), cleanup("sun")]),
    [
      "cleanups.0.title: The owner accepted this cleanup already.",
      "cleanups.2.title: It is the same as an earlier one.",
    ],
  );
});
