import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type KindId } from "../../shared/schema/kinds.ts";
import { type Suggestion } from "../../shared/schema/bots.ts";

// The module reads the address of the page.
Object.assign(globalThis, {
  location: { hostname: "127.0.0.1", search: "" },
});
const { setupFor } = await import("./setup.ts");

test("A new bot starts with what the project saved for its kind", () => {
  const settings: Suggestion["settings"] = {
    ...{ orchestrator: "orca", account: "one", provider: "claude" },
  };
  const suggestions: Suggestion[] = [
    { sourceId: "/app", use: "auto", settings },
  ];
  const start = (sourceId: string, kind: KindId) =>
    setupFor({ suggestions }, { sourceId, kind }, "paseo");
  assert.deepEqual(start("/app", "implementer"), settings);
  const standard = { provider: "codex", orchestrator: "paseo" };
  assert.deepEqual(start("/app", "reviewer"), standard);
  assert.deepEqual(start("/other", "implementer"), standard);
});
