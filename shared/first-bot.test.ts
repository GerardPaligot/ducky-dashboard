import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { firstLook, firstSettings } from "./first-bot.ts";
import { app, first } from "./follow.fixture.ts";
import { type Suggestion } from "./schema/bots.ts";
import { type KindId } from "./schema/kinds.ts";

test("A new bot starts with what the project saved for its kind", () => {
  const settings: Suggestion["settings"] = {
    ...{ orchestrator: "orca", account: "one", provider: "claude" },
  };
  const suggestions: Suggestion[] = [
    { sourceId: "/app", use: "auto", settings },
  ];
  const start = (
    sourceId: string,
    kind: KindId,
    saved?: Parameters<typeof firstSettings>[3],
  ) => firstSettings(suggestions, { sourceId, kind }, "paseo", saved);
  assert.deepEqual(start("/app", "implementer"), settings);
  const standard = { provider: "codex", orchestrator: "paseo" };
  assert.deepEqual(start("/app", "reviewer"), standard);
  assert.deepEqual(start("/other", "implementer"), standard);
  const own = () => ({ provider: "claude" });
  assert.deepEqual(start("/app", "implementer", own), settings);
  assert.deepEqual(start("/other", "implementer", own), {
    ...{ provider: "claude", orchestrator: "paseo" },
  });
});

test("A new bot gets a name and a picture that no other one has", () => {
  const { bots = [] } = first();
  const look = firstLook(bots, app, "chief");
  assert.ok(look.instructions);
  const again = firstLook(
    [...bots, { ...bots[0], ...look, id: "new", sourceId: app, kind: "chief" }],
    ...([app, "chief"] as const),
  );
  assert.equal(again.name, look.name + " 2");
  assert.notEqual(again.picture, look.picture);
  assert.equal(again.instructions, "");
});
