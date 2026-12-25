import { test } from "node:test";
import assert from "node:assert/strict";
import { type Configuration } from "../../shared/schema/configurations.ts";
import { fill, missingSide } from "./configurations.ts";

const saved = (
  sourceId: string,
  profile: Configuration["profile"],
  account: string,
  side: Configuration["side"] = "first",
): Configuration => ({
  sourceId,
  side,
  profile,
  settings: { orchestrator: "orca", account, provider: "claude" },
});
const here = {
  sourceId: "/work/app",
  side: "first",
  profile: "investigator",
} as const;
const browser = { provider: "claude", model: "opus" } as const;
const own = saved("/work/app", "investigator", "own");
const all = saved("/work/app", "all", "shared");

test("The first configuration that exists fills the form", () => {
  const others = [
    saved("/work/other", "investigator", "other"),
    saved("/work/app", "auto", "auto"),
    saved("/work/app", "investigator", "second", "second"),
  ];
  const list = [...others, all, own];
  const paseo = { orchestrator: "paseo" } as const;
  assert.deepEqual(fill(list, here, { ...paseo, browser }), {
    from: "profile",
    choices: { orchestrator: "orca", account: "own", provider: "claude" },
  });
  assert.deepEqual(fill([...others, all], here, { ...paseo, browser }), {
    from: "all",
    choices: { orchestrator: "orca", account: "shared", provider: "claude" },
  });
  assert.deepEqual(fill(others, here, { ...paseo, browser }), {
    from: "browser",
    choices: { orchestrator: "paseo", provider: "claude", model: "opus" },
  });
  assert.deepEqual(fill(others, here, paseo), {
    from: "standard",
    choices: { orchestrator: "paseo", provider: "codex" },
  });
});

test("Each agent of a comparison has its own configuration and standard choice", () => {
  const second = { ...here, side: "second" } as const;
  const tool = { orchestrator: "paseo" } as const;
  assert.deepEqual(fill([own, all], second, tool), {
    from: "standard",
    choices: { orchestrator: "paseo", provider: "claude" },
  });
  const list = [own, saved("/work/app", "all", "pair", "second")];
  assert.equal(fill(list, second, tool).choices.account, "pair");
});

test("Without a project, a saved configuration does not apply", () => {
  const { from } = fill(
    [own, all],
    { side: "first", profile: "investigator" },
    { orchestrator: "paseo" },
  );
  assert.equal(from, "standard");
});

test("The missing agent differs from the one that started", () => {
  const codex = { orchestrator: "paseo", provider: "codex" } as const;
  const claude = { orchestrator: "paseo", provider: "claude" } as const;
  const opus = { ...claude, model: "opus" };
  assert.equal(missingSide(codex, { first: codex, second: claude }), "second");
  assert.equal(missingSide(claude, { first: codex, second: claude }), "first");
  // Saved configurations can put the providers the other way round.
  assert.equal(missingSide(codex, { first: claude, second: codex }), "first");
  assert.equal(missingSide(claude, { first: claude, second: opus }), "second");
  assert.equal(missingSide(claude, { first: claude, second: claude }), "first");
});
