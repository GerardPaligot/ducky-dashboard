import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { parentsIn, signsOf, tableIn, variablesIn } from "./signs.ts";

const orca = { tool: "orca", id: "o-1" };
const paseo = { tool: "paseo", id: "p-1" };
const inOrca = {
  ORCA_AGENT_SESSION_ID: "o-1",
  ORCA_STRUCTURED_SESSION: "1",
};
const inPaseo = { PASEO_AGENT_ID: "p-1", PASEO_AGENT_CWD: "/w" };
const claude = { CLAUDECODE: "1" };
const codex = { CODEX_THREAD_ID: "c" };

test("The command finds its agent in every case that a real agent showed", () => {
  for (const [says, seen, agents] of [
    ["Claude Code in Orca", [{ ...inOrca, ...claude }, inOrca], [orca]],
    ["Codex in Orca", [{ ...inOrca, ...codex }, inOrca], [orca]],
    ["Claude Code in Paseo", [{ ...inPaseo, ...claude }, inPaseo], [paseo]],
    ["Codex in Paseo", [{ ...inPaseo, ...codex }, inPaseo], [paseo]],
    // It removed its own variables, or ran with none at all.
    ["Orca, one removed", [{ ORCA_STRUCTURED_SESSION: "1" }, inOrca], [orca]],
    ["Orca, all removed", [{}, {}, inOrca, {}], [orca]],
    ["Paseo, one removed", [{ PASEO_AGENT_CWD: "/w" }, inPaseo], [paseo]],
    ["Paseo, all removed", [{}, {}, inPaseo, {}], [paseo]],
    // Detached from a tool that keeps no parent: the known way around.
    ["Paseo, detached", [{}, {}], []],
  ] as const)
    assert.deepEqual(
      signsOf({ seen: [...seen], complete: true }),
      { agents: [...agents], unclear: false },
      says,
    );
});

test("A terminal of the owner has no agent, and is not unclear", () => {
  for (const [says, seen, complete] of [
    ["alone", [{}, {}], true],
    ["alone, and its parents cannot be read", [{}], false],
    ["Claude Code in a plain terminal", [claude, claude, {}], true],
    ["Codex in a plain terminal", [codex, {}], true],
    // What these tools give to a terminal, which is no sign of an agent.
    ["in Orca", [variablesIn("zsh ORCA_PANE_KEY=1")], true],
    ["in Paseo", [variablesIn("zsh PASEO_WORKSPACE_ID=1")], true],
  ] as const)
    assert.deepEqual(
      signsOf({ seen: [...seen], complete }),
      { agents: [], unclear: false },
      says,
    );
});

test("An agent tool without an ID is unclear", () => {
  for (const [says, seen, complete] of [
    ["the sign of Orca", [{}, { ORCA_STRUCTURED_SESSION: "1" }], true],
    ["the sign of Paseo", [{ PASEO_AGENT_CWD: "/w" }], true],
    ["Claude Code, and no end", [claude], false],
    ["Codex, and no end", [{}, codex], false],
  ] as const)
    assert.deepEqual(
      signsOf({ seen: [...seen], complete }),
      { agents: [], unclear: true },
      says,
    );
});

test("Claude Code or Codex in a terminal of Orca says so", () => {
  const pane = { ORCA_PANE_KEY: "1" };
  const signs = { agents: [], unclear: false, terminal: "orca" };
  for (const program of [claude, codex])
    assert.deepEqual(
      signsOf({ seen: [{}, { ...pane, ...program }, pane], complete: true }),
      signs,
    );
  assert.deepEqual(
    signsOf({ seen: [{ ...pane, ...claude }], complete: false }),
    { agents: [], unclear: true },
  );
  // The ID of an agent says more.
  assert.deepEqual(
    signsOf({ seen: [{ ...pane, ...claude }, inOrca], complete: true }),
    { agents: [orca], unclear: false },
  );
});

test("Every ID counts, and the one that a bot cannot change is the last", () => {
  const { agents } = signsOf({
    seen: [{ ORCA_AGENT_SESSION_ID: "false" }, inPaseo, inOrca, inOrca],
    complete: true,
  });
  assert.deepEqual(agents, [{ tool: "orca", id: "false" }, paseo, orca]);
  // Also when the bot sets its own ID too.
  const twice = signsOf({ seen: [inOrca, inPaseo, inOrca], complete: true });
  assert.deepEqual(twice.agents, [paseo, orca]);
});

test("The parents go up to the first process", () => {
  const table = tableIn("    1     0\n  20     1\n 300    20\n");
  const parentOf = (pid: number) => table.get(pid);
  assert.deepEqual(parentsIn(300, parentOf), {
    ...{ pids: [300, 20, 1], complete: true },
  });
  // One that ended, one outside of a sandbox, and a chain that never ends.
  assert.deepEqual(parentsIn(7, parentOf), { pids: [7], complete: false });
  assert.deepEqual(parentsIn(0, parentOf), { pids: [], complete: false });
  const endless = parentsIn(2, () => 2);
  assert.deepEqual([endless.pids.length, endless.complete], [40, false]);
});

test("Only the names of the signs leave the output of ps", () => {
  assert.deepEqual(
    variablesIn(
      "node x.js TOKEN=secret PASEO_AGENT_ID=p-1 PASEO_AGENT_CWD=/a folder NOT_CLAUDECODE=1",
    ),
    { PASEO_AGENT_ID: "p-1", PASEO_AGENT_CWD: "/a" },
  );
});
