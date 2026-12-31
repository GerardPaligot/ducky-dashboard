import "../testing/setup.ts";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { harnessOf, sameHarness } from "../shared/harness.ts";
import { workbench } from "../shared/harness.fixture.ts";
import { type Harness } from "../shared/schema/harness.ts";
import { teamId } from "../shared/schema/team.ts";
import { type FoundSkill } from "./orchestrators/tools.ts";
import { withWorkbench } from "./harness.fixture.ts";
import { change, join as follow, twoTeams, work } from "./team.fixture.ts";
import { automatic, world, type World } from "./workflows.fixture.ts";

// The routes of the harness: what is installed, if a start has its plugin, and the choice.

const ducky: Harness = { kind: "ducky" };

const check = (w: World, more: Record<string, string> = {}) =>
  w.get(
    "harness/check?" +
      new URLSearchParams({
        ...{ sourceId: w.root, profile: "auto" },
        ...{ orchestrator: "paseo", provider: "codex", account: "codex" },
        ...more,
      }).toString(),
  );

const save = (w: World, place: string, harness: unknown, named?: string[]) =>
  w.post("harness", { place, harness, named });

test("The page lists the plugins of this computer, and says when Ducky cannot read them", async (t) => {
  const w = await world(t, automatic);
  const write = (path: string, text: string) => {
    const file = join(w.services.home, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const list = async () => (await w.get("harness/plugins")).body;
  assert.deepEqual(await list(), {
    claude: { plugins: [] },
    codex: { plugins: [] },
  });
  write(".codex/config.toml", '[plugins."bench@market"]');
  write(".codex/plugins/cache/market/bench/1/skills/build/SKILL.md", "Do it.");
  assert.deepEqual((await list()).codex, {
    plugins: [{ name: "bench", skills: ["build"] }],
  });
  write(".claude/plugins/installed_plugins.json", "{");
  const { claude, codex } = await list();
  assert.match(claude.problem, /could not read the plugins of Claude Code/);
  assert.equal(codex.plugins.length, 1);
});

test("The form learns each state of a plugin before the start", async (t) => {
  const w = await world(t, automatic);
  assert.deepEqual((await check(w)).body, { state: "ready" });
  const { plugin } = await withWorkbench(w);
  assert.deepEqual((await check(w)).body, { state: "ready" });
  assert.deepEqual(plugin.asked.at(-1)!.names, ["workbench:build"]);
  const states: [FoundSkill, string, RegExp][] = [
    ["missing", "missing", /^Codex does not have the plugin workbench for/],
    ["off", "off", /^The plugin workbench of Codex is turned off for this/],
    ["noSkill", "noSkill", /does not have the skill build\. Update it/],
    ["unknown", "unchecked", /^Ducky cannot read the plugins of Codex for/],
  ];
  for (const [found, state, reason] of states) {
    plugin.found = found;
    const { body, status } = await check(w);
    assert.equal(status, 200);
    assert.equal(body.state, state);
    assert.match(body.reason, reason);
    assert.deepEqual([body.plugin, body.skill], ["workbench", "build"]);
  }
  // A use without a skill asks nothing.
  const before = plugin.asked.length;
  const reviewer = await check(w, { profile: "reviewer" });
  assert.deepEqual(reviewer.body, { state: "ready" });
  assert.equal(plugin.asked.length, before);
  assert.equal((await check(w, { sourceId: "elsewhere" })).status, 403);
  assert.equal((await check(w, { profile: "sample" })).status, 400);
});

test("A check that gets no answer says so, and does not call the plugin missing", async (t) => {
  const w = await world(t, automatic);
  const { plugin } = await withWorkbench(w);
  plugin.answer = () => Promise.reject(Error("private"));
  const failed = await check(w);
  assert.equal(failed.status, 502);
  assert.match(
    failed.body.error,
    /^Ducky could not check the plugin workbench/,
  );
  // Its disk hangs.
  plugin.answer = () => new Promise(() => {});
  const wait = globalThis.setTimeout;
  const limits: unknown[] = [];
  // The same limit, without the wait.
  t.mock.method(globalThis, "setTimeout", ((act: () => void, ms: number) => {
    limits.push(ms);
    return wait(act, ms === 10_000 ? 50 : ms);
  }) as typeof setTimeout);
  assert.equal((await check(w)).status, 502);
  assert.ok(limits.includes(10_000));
});

test("A harness is saved for a place with bots, with names that can only be names", async (t) => {
  const w = await world(t, automatic);
  assert.equal((await save(w, "elsewhere", workbench)).status, 403);
  const own = { ...workbench, plugins: { claude: "ducky" } };
  assert.equal((await save(w, w.root, own)).status, 400);
  const path = { ...workbench, plugins: { claude: "../away" } };
  assert.equal((await save(w, w.root, path)).status, 400);
  assert.deepEqual((await w.read()).harnesses, []);
  assert.equal((await save(w, w.root, workbench)).status, 200);
  assert.equal((await save(w, w.root, ducky)).status, 200);
  assert.deepEqual((await w.read()).harnesses, [
    { place: w.root, harness: ducky },
  ]);
  assert.equal((await save(w, w.root, null)).status, 200);
  assert.deepEqual((await w.read()).harnesses, []);
});

test("A change of a team names the projects that it changes", async (t) => {
  const { w, other } = await twoTeams(t);
  // My team also gives its harness to a team without its own.
  const wrong = await save(w, teamId, workbench, [w.root]);
  assert.equal(wrong.status, 409);
  const changed = wrong.body.projects as { id: string; name: string }[];
  assert.deepEqual(
    changed.map(({ id }) => id).toSorted(),
    [w.root, other].toSorted(),
  );
  assert.ok(changed.every(({ name }) => name && !name.includes("/")));
  assert.deepEqual((await w.read()).harnesses, []);
  assert.equal((await save(w, teamId, workbench)).status, 409);
  const right = await save(w, teamId, workbench, [w.root, other]);
  assert.equal(right.status, 200, JSON.stringify(right.body));
  assert.equal((await save(w, work, ducky, [other, w.root])).status, 409);
  assert.equal((await save(w, work, ducky, [other])).status, 200);
  assert.ok(sameHarness(harnessOf(other), ducky));
  assert.ok(sameHarness(harnessOf(w.root), workbench));
  // The same one again changes nobody.
  assert.equal((await save(w, work, ducky, [])).status, 200);
});

test("A project that stops following keeps its harness", async (t) => {
  const { w, other } = await twoTeams(t);
  assert.equal((await save(w, work, workbench, [other])).status, 200);
  await change(w, { type: "stop", sourceId: other });
  const rowOf = async () =>
    (await w.read()).harnesses!.find((h) => h.place === other)?.harness;
  assert.deepEqual(await rowOf(), workbench);
  // The team changes, and the project does not.
  assert.equal((await save(w, work, ducky, [])).status, 200);
  assert.ok(sameHarness(harnessOf(other), workbench));
  // It keeps its own in a team with another one.
  await follow(w, work, other);
  assert.deepEqual(await rowOf(), workbench);
  await change(w, { type: "stop", sourceId: other });
  // In a team with the same one, it follows this one too.
  assert.equal((await save(w, work, workbench, [])).status, 200);
  await follow(w, work, other);
  assert.equal(await rowOf(), undefined);
  assert.ok(sameHarness(harnessOf(other), workbench));
});

test("A project that joins a team with another harness says it before the click", async (t) => {
  const { w } = await twoTeams(t);
  const alone = (await w.addProject()).sourceId;
  assert.equal((await save(w, work, workbench)).status, 409);
  const answer = await save(w, work, workbench, [await otherOf(w, work)]);
  assert.equal(answer.status, 200);
  const { projects } = await follow(w, work, alone);
  assert.deepEqual(
    projects[0].workflow!.filter(({ what }) => what === "Harness"),
    [
      {
        ...{ what: "Harness", before: "Ducky's instructions" },
        after: "Custom, with workbench",
      },
    ],
  );
  assert.ok(sameHarness(harnessOf(alone), workbench));
});

test("A team that is removed leaves nothing for a team with the same ID", async (t) => {
  const { w, other } = await twoTeams(t);
  assert.equal((await save(w, work, workbench, [other])).status, 200);
  await change(w, { type: "stop", sourceId: other });
  await change(w, { type: "remove", team: work });
  assert.deepEqual(
    (await w.read()).harnesses!.map(({ place }) => place),
    [other],
  );
});

test("The harness of My team still counts for the other projects without that team", async (t) => {
  const { w, other } = await twoTeams(t);
  const named = [w.root, other];
  assert.equal((await save(w, teamId, workbench, named)).status, 200);
  await change(w, { type: "stop", sourceId: w.root });
  await change(w, { type: "remove", team: teamId });
  assert.ok(sameHarness(harnessOf(other), workbench));
});

// The project that follows this team.
const otherOf = async (w: World, team: string) =>
  (await w.read()).follows!.find((f) => f.team === team)!.sourceId;
