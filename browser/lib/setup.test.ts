import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type Suggestion } from "../../shared/schema/bots.ts";

// The module reads the address of the page.
Object.assign(globalThis, {
  location: { hostname: "127.0.0.1", search: "" },
});
const { setupFor } = await import("./setup.ts");

test("A new bot starts with what the project saved for its job", () => {
  const settings: Suggestion["settings"] = {
    ...{ orchestrator: "orca", account: "one", provider: "claude" },
  };
  const suggestions: Suggestion[] = [
    { sourceId: "/app", job: "auto", settings },
  ];
  const start = (sourceId: string, job: Suggestion["job"]) =>
    setupFor({ suggestions }, { sourceId, job }, "paseo");
  assert.deepEqual(start("/app", "auto"), settings);
  const standard = { provider: "codex", orchestrator: "paseo" };
  assert.deepEqual(start("/app", "reviewer"), standard);
  assert.deepEqual(start("/other", "auto"), standard);
});
