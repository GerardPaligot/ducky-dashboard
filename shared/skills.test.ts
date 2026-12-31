import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { lists, messages } from "./prompts.fixture.ts";
import { profiles } from "./schema/profiles.ts";
import { setHarnesses } from "./harness.ts";
import { type Harness } from "./schema/harness.ts";
import { type ProfileId } from "./schema/profiles.ts";
import { openingOf } from "./skills.ts";

const custom: Harness = {
  kind: "custom",
  plugins: { claude: "workbench", codex: "bench" },
  uses: {
    build: { skill: "build", note: "Be brief." },
    design: { skill: "draw" },
  },
};

test("Without a harness, no use starts with a skill", () => {
  setHarnesses(() => ({}));
  for (const provider of ["claude", "codex", "sample"])
    for (const { id } of profiles)
      assert.deepEqual(openingOf(id, provider, "/demo"), { kind: "none" });
});

test("A use starts with the skill of its harness, with the mark of its tool", () => {
  setHarnesses(() => ({ harnesses: [{ place: "/demo", harness: custom }] }));
  const opening = (id: ProfileId, provider: string) =>
    openingOf(id, provider, "/demo");
  assert.deepEqual(opening("auto", "claude"), {
    ...{ kind: "skill", text: "/workbench:build", note: "Be brief." },
  });
  assert.deepEqual(opening("architect", "codex"), {
    ...{ kind: "skill", text: "$bench:draw" },
  });
  // It has no skill for this use, and no plugin for this tool.
  assert.deepEqual(opening("challenger", "claude"), { kind: "none" });
  assert.deepEqual(opening("auto", "sample"), { kind: "none" });
  assert.deepEqual(opening("custom", "claude"), { kind: "none" });
});

test("No prompt for another tool names a skill", () => {
  setHarnesses(() => ({ harnesses: [{ place: "my-team", harness: custom }] }));
  const all = messages(lists[0], "sample");
  assert.ok(all.size);
  for (const [name, text] of all)
    assert.doesNotMatch(text, /^[/$][\w.-]+:/, name);
});
