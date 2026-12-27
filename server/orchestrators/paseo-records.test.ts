import "../../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { folder } from "../../testing/folder.ts";
import { createPaseo } from "./paseo.ts";

const minute = 60_000;

const at = (provider: string, sessionId: string) => ({
  ...{ provider, sessionId, nativeHandle: sessionId, metadata: { title: "x" } },
});

// What Paseo saves about its agents, and what its providers answer.
function paseo(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const home = folder("paseo");
  const state = { failing: [] as string[], diagnosed: [] as string[] };
  const tool = createPaseo(async ([command, verb, id]) => {
    assert.deepEqual([command, verb], ["provider", "diagnostic"]);
    state.diagnosed.push(id);
    if (state.failing.includes(id)) throw Error("private");
    const settings = JSON.stringify({ configDirectory: "/settings/" + id });
    const name = id === "opencode" ? "OpenCode" : "Claude Code";
    return { provider: id, diagnostic: `${name}\n  Auth: ${settings}` };
  }, home);
  return {
    state,
    records: async (...ids: string[]) => tool.records!(ids),
    save(id: string, provider: string, more: object = {}) {
      const path = join(home, "agents", "private-app");
      mkdirSync(path, { recursive: true });
      const persistence = at(provider, "of-" + id);
      writeFileSync(
        join(path, id + ".json"),
        JSON.stringify({ id, title: "x", labels: {}, persistence, ...more }),
      );
    },
    remove: (id: string) =>
      rmSync(join(home, "agents", "private-app", id + ".json")),
    startedBy: (parent: string) => ({
      labels: { "paseo.parent-agent-id": parent },
    }),
  };
}

test("Paseo says where each agent keeps its conversations, with those that it started", async (t) => {
  const p = paseo(t);
  p.save("one", "claude-work", {
    previousSessions: [at("codex", "before")],
  });
  p.save("child", "claude", p.startedBy("one"));
  p.save("grandchild", "claude", p.startedBy("child"));
  p.save("other", "claude");
  p.save("unsupported", "opencode");
  const found = await p.records("one", "unsupported", "gone");
  assert.deepEqual(
    found
      .map((r) => [r.agentId, r.parentId, r.provider, r.home, ...r.sessions])
      .sort(),
    [
      ["child", "one", "claude", "/settings/claude", "of-child"],
      ["grandchild", "child", "claude", "/settings/claude", "of-grandchild"],
      ["one", undefined, "claude", "/settings/claude-work", "of-one"],
      ["one", undefined, "codex", undefined, "before"],
    ],
  );
});

test("Paseo asks a provider once, and one that failed again only after an hour", async (t) => {
  const p = paseo(t);
  p.save("works", "claude-work");
  p.save("fails", "claude-lost");
  p.save("unused", "claude-unused");
  p.save("codex", "codex");
  p.state.failing = ["claude-lost"];
  const read = async () =>
    (await p.records("works", "fails", "codex")).map((r) => r.agentId).sort();
  // Two reads at the same time share the question.
  await Promise.all([read(), read()]);
  for (let i = 0; i < 59; i++) {
    // Without an answer, the agent is unknown. The others are not.
    assert.deepEqual(await read(), ["codex", "works"]);
    t.mock.timers.tick(minute);
  }
  assert.deepEqual(p.state.diagnosed.sort(), ["claude-lost", "claude-work"]);
  p.state.failing = [];
  t.mock.timers.tick(2 * minute);
  assert.deepEqual(await read(), ["codex", "fails", "works"]);
  t.mock.timers.tick(48 * 60 * minute);
  await read();
  assert.deepEqual(p.state.diagnosed.sort(), [
    ...["claude-lost", "claude-lost", "claude-work"],
  ]);
});

test("Paseo reads again only the files of the agents that changed", async (t) => {
  const p = paseo(t);
  for (const id of ["one", "two", "three"]) p.save(id, "codex");
  const parse = t.mock.method(JSON, "parse");
  const read = async () => {
    parse.mock.resetCalls();
    const found = await p.records("one", "two", "three", "four");
    const sessions = found.flatMap((r) => r.sessions).sort();
    return [parse.mock.callCount(), ...sessions];
  };
  assert.deepEqual(await read(), [3, "of-one", "of-three", "of-two"]);
  assert.deepEqual(await read(), [0, "of-one", "of-three", "of-two"]);
  p.save("two", "codex", { persistence: at("codex", "moved") });
  p.save("four", "codex");
  p.remove("three");
  assert.deepEqual(await read(), [2, "moved", "of-four", "of-one"]);
});

test("Without its folder or with another host, Paseo knows no record", async (t) => {
  const p = paseo(t);
  assert.deepEqual(await p.records("one"), []);
  p.save("one", "claude");
  process.env.PASEO_HOST = "example.com";
  t.after(() => delete process.env.PASEO_HOST);
  assert.deepEqual(await p.records("one"), []);
  assert.deepEqual(p.state.diagnosed, []);
});
