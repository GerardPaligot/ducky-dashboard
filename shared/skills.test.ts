import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { lists, messages } from "./prompts.fixture.ts";
import { profiles } from "./schema/profiles.ts";
import { lacksSkill, openingOf, stepLacksSkill } from "./skills.ts";

const sample = { orchestrator: "orca", provider: "sample" } as const;

test("A tool without the skills starts every use that needs none", () => {
  const refused = profiles
    .map(({ id }) => id)
    .filter((id) => lacksSkill(id, sample));
  assert.deepEqual(refused.sort(), [
    ...["architect", "auto", "challenger", "perf-improver"],
  ]);
  assert.equal(
    lacksSkill("auto", sample),
    "This use starts with instructions that Sample does not have. Choose another tool or another use.",
  );
  for (const provider of ["claude", "codex"])
    for (const { id } of profiles)
      assert.equal(lacksSkill(id, { ...sample, provider }), undefined);
  assert.deepEqual(openingOf("auto", "claude"), {
    ...{ kind: "skill", text: "/dstack:auto" },
  });
});

test("No prompt for another tool names a skill", () => {
  const all = messages(lists[0], "sample");
  assert.ok(all.size);
  for (const [name, text] of all) assert.doesNotMatch(text, /[/$]dstack/, name);
});

test("A bot that continues the work needs its skill too", () => {
  const step = (profile: "auto" | "custom") => ({
    ...{ ...sample, profile, prompt: "" },
    bot: { id: "11111111-1111-4111-8111-111111111111", instructions: "" },
  });
  const review = [step("custom")];
  assert.equal(stepLacksSkill({ workflow: { review } } as never), undefined);
  assert.match(
    stepLacksSkill({ workflow: { review, fix: step("auto") } } as never)!,
    /Sample does not have/,
  );
});
