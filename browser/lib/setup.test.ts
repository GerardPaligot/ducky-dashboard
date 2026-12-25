import { test } from "node:test";
import assert from "node:assert/strict";
import { type Bot } from "../../shared/schema/bots.ts";

// The module reads the address of the page.
Object.assign(globalThis, {
  location: { hostname: "127.0.0.1", search: "" },
});
const { setupFor } = await import("./setup.ts");

const bot = (provider: Bot["settings"]["provider"]): Bot => ({
  ...{ id: provider, sourceId: "/app", name: provider, picture: "cat" },
  settings: { orchestrator: "paseo", account: "one", provider },
  ...{ job: "auto", instructions: "", comments: false },
});

test("A second bot with the same job starts with the other provider", () => {
  const start = (bots: Bot[], job: Bot["job"] = "auto") =>
    setupFor({ bots }, { sourceId: "/app", job }, "paseo").provider;
  assert.equal(start([]), "codex");
  assert.equal(start([bot("codex")]), "claude");
  assert.equal(start([bot("claude")]), "codex");
  // Another job, or a deleted bot, is not a first one.
  assert.equal(start([bot("codex")], "reviewer"), "codex");
  assert.equal(start([{ ...bot("codex"), deleted: true }]), "codex");
});
