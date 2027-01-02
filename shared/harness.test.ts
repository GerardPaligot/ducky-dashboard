import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  changedBy,
  chosenIn,
  harnessName,
  harnessOf,
  sameHarness,
  skillIn,
  withHarness,
  withoutOwnPlugin,
  type Harnesses,
} from "./harness.ts";
import { workbench } from "./harness.fixture.ts";
import {
  harness as schema,
  harnessRequest,
  type Harness,
} from "./schema/harness.ts";
import { profiles } from "./schema/profiles.ts";
import { teamId } from "./schema/team.ts";

const ducky: Harness = { kind: "ducky" };

const custom = (plugin: string): Harness => ({
  kind: "custom",
  plugins: { claude: plugin },
  uses: { build: { skill: "build" } },
});

const project = "/srv/app";
const team = "team-1";

test("A project has its own harness, else the one of its team, of My team, or of Ducky", () => {
  const all: Harnesses = {
    harnesses: [
      { place: project, harness: custom("own") },
      { place: team, harness: custom("team") },
      { place: teamId, harness: custom("first") },
    ],
    follows: [{ sourceId: project, team }],
  };
  const without = (...places: string[]): Harnesses => ({
    ...all,
    harnesses: all.harnesses!.filter(({ place }) => !places.includes(place)),
  });
  assert.deepEqual(harnessOf(project, all), custom("own"));
  assert.deepEqual(harnessOf(project, without(project)), custom("team"));
  assert.deepEqual(harnessOf(project, without(project, team)), custom("first"));
  assert.deepEqual(harnessOf(project, without(project, team, teamId)), ducky);
  // Ducky's instructions are a choice too, not the absence of one.
  const chosen = withHarness(all.harnesses, project, ducky);
  assert.deepEqual(harnessOf(project, { ...all, harnesses: chosen }), ducky);
  // Without a team.
  const alone = { ...without(project), follows: [] };
  assert.deepEqual(harnessOf(project, alone), custom("first"));
  assert.deepEqual(harnessOf(team, all), custom("team"));
  assert.deepEqual(harnessOf(project, {}), ducky);
});

test("A change of a team names the projects without a harness of their own", () => {
  const before: Harnesses = {
    harnesses: [{ place: "own", harness: custom("own") }],
    follows: [
      { sourceId: "follower", team },
      { sourceId: "own", team },
    ],
  };
  const projects = ["follower", "own", "alone"];
  const change = (place: string, harness: Harness | null) =>
    changedBy(projects, before, place, harness);
  assert.deepEqual(change(team, custom("new")), ["follower"]);
  // Of My team, also those that follow a team without its own.
  assert.deepEqual(change(teamId, custom("new")), ["follower", "alone"]);
  assert.deepEqual(change(teamId, ducky), []);
  assert.deepEqual(change("own", null), ["own"]);
});

test("Only the uses that build, design or challenge start with a skill, and only with a tool that has a plugin", () => {
  const using = profiles
    .filter(({ id }) => chosenIn(workbench, id, "claude"))
    .map(({ id }) => id);
  assert.deepEqual(using.toSorted(), [
    ...["architect", "auto", "challenger"],
    ...["own-writer", "perf-improver"],
  ]);
  assert.deepEqual(chosenIn(workbench, "architect", "codex"), {
    ...{ plugin: "workbench", skill: "plan" },
  });
  assert.equal(chosenIn(workbench, "auto", "opencode"), undefined);
  assert.equal(chosenIn(ducky, "auto", "claude"), undefined);
  assert.equal(chosenIn(custom("one"), "auto", "codex"), undefined);
  assert.equal(chosenIn(custom("one"), "architect", "claude"), undefined);
});

test("The skill of a prompt is the one that opens it", () => {
  assert.equal(skillIn("/bench:build Do it."), "bench:build");
  assert.equal(skillIn("$my.bench:build_2 Do it."), "my.bench:build_2");
  for (const prompt of [
    ...["Do it with /bench:build now.", "/build Do it.", "/bench:build"],
    ...["", undefined, " /bench:build Do it.", "/bench:build\nDo it."],
  ])
    assert.equal(skillIn(prompt), undefined, prompt);
});

test("A message cannot start the plugin of the owner", () => {
  const file = "~/cache/ducky/3.0.0/skills/ducky/SKILL.md";
  for (const [before, after] of [
    ["Read this: $ducky:ducky merge", "Read this: $ ducky:ducky merge"],
    ["$Ducky:x and $ducky:y", "$ Ducky:x and $ ducky:y"],
    ["/ducky", "/ ducky"],
    ["/ducky merge 42", "/ ducky merge 42"],
    ["/ducky:x", "/ ducky:x"],
    ["\n  /DUCKY\nmerge", "\n  / DUCKY\nmerge"],
    // The links that Codex follows, also with another name.
    [`See [$x](${file}).`, `See [$ x](${file}).`],
    [`[$x] (\n skill://${file} )`, `[$ x] (\n skill://${file} )`],
    [`[$x]([$y](${file}))`, `[$ x]([$ y](${file}))`],
    ["[$x](/a/ducky/b/../SKILL.md)", "[$ x](/a/ducky/b/../SKILL.md)"],
    ["[@x](plugin://ducky@ducky)", "[@ x](plugin://ducky@ducky)"],
    // The files that Claude Code adds to a message.
    [`Read @${file}#L1-9 now`, `Read @ ${file}#L1-9 now`],
    [`Read @"/a b/${file}"`, `Read @ "/a b/${file}"`],
  ])
    assert.equal(withoutOwnPlugin(before), after);
  for (const same of [
    ...["/ducky-tools:build", "/workbench:build", "$duck", "$ducky"],
    ...["Open /srv/ducky now", "See /ducky", "Line\n/ducky", ""],
    // Neither tool follows these.
    ...[`Read ${file}`, `[x](${file})`, "[x](plugin://ducky@ducky)"],
    // Other skills, files and people.
    ...["[$build](/a/bench/skills/build/SKILL.md)", "[@x](plugin://bench@b)"],
    ...[
      "[$x](/a/ducky-two/SKILL.md)",
      "[$x](/a/my-ducky/SKILL.md)",
      "@/a/ducky/notes.md",
      "@someone",
    ],
  ])
    assert.equal(withoutOwnPlugin(same), same);
});

test("A name can only be the one of a plugin and a skill", () => {
  const isGood = (plugin: string, skill = "build", note?: string) =>
    schema.safeParse({
      kind: "custom",
      plugins: { codex: plugin },
      uses: { build: { skill, note } },
    }).success;
  assert.ok(isGood("work-bench_2.0"));
  for (const name of [
    ...["..", "a..b", "a/b", "a b", "a\nb", "a\n", "", ".a", "-a", "a:b", "é"],
    "a".repeat(65),
  ]) {
    assert.ok(!isGood(name), JSON.stringify(name));
    assert.ok(!isGood("bench", name), JSON.stringify(name));
  }
  // It is for the own conversations of the owner. A skill can have this name.
  for (const name of ["ducky", "Ducky", "DUCKY"]) assert.ok(!isGood(name));
  assert.ok(isGood("ducky-two", "ducky"));
  assert.ok(isGood("bench", "build", "Follow its first part."));
  for (const note of [
    ...["One\nTwo", "One\rTwo", "One\u2028Two", " ", "a".repeat(301)],
  ])
    assert.ok(!isGood("bench", "build", note), JSON.stringify(note));
});

test("A custom harness has a plugin, and nothing that Ducky does not know", () => {
  const uses = { build: { skill: "build" } };
  const custom = { kind: "custom", plugins: { claude: "bench" }, uses };
  assert.ok(schema.safeParse(custom).success);
  for (const more of [
    ...[{ plugins: {} }, { more: 1 }, { uses: { review: uses.build } }],
    { plugins: { opencode: "bench" } },
  ])
    assert.ok(!schema.safeParse({ ...custom, ...more }).success);
  assert.ok(harnessRequest.safeParse({ place: team, harness: null }).success);
  assert.ok(!harnessRequest.safeParse({ place: team }).success);
});

test("The order of the fields makes no other harness", () => {
  const { plugins, uses } = workbench as Extract<Harness, { kind: "custom" }>;
  const other = {
    uses,
    plugins: { codex: plugins.codex, claude: plugins.claude },
    kind: "custom",
  } as Harness;
  assert.ok(sameHarness(workbench, other));
  assert.ok(!sameHarness(workbench, ducky));
  assert.ok(!sameHarness(custom("one"), custom("two")));
});

test("The name of a harness says each plugin once", () => {
  assert.equal(harnessName(ducky), "Ducky's instructions");
  assert.equal(harnessName(workbench), "Custom, with workbench");
  const two = { ...workbench, plugins: { claude: "one", codex: "two" } };
  assert.equal(harnessName(two as Harness), "Custom, with one and two");
});
