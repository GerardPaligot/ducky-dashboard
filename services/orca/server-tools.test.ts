import "../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { type LaunchInput } from "../../server/orchestrators/index.ts";
import { type Agent } from "../../shared/schema/agents.ts";
import { fixture } from "./server.fixture.ts";
import { createOrca } from "./server.ts";

// Everything that Ducky asks Orca, in order.
function asking(f = fixture()) {
  const asked: string[][] = [];
  const orca = createOrca(async (args) => {
    asked.push(args);
    if (args[0] === "agent" && args[1] === "launch")
      return {
        worktreeId: "repo-1::/work",
        outcome: { kind: "structured", sessionId: "launched" },
      };
    return f.state.run(args);
  });
  return { asked, f, orca };
}

const input = (more: Partial<LaunchInput>): LaunchInput => ({
  ...{ requestId: "one", provider: "codex", account: "system" },
  ...{ name: "Name", prompt: "$dstack:auto Do it.", ...more },
});

const agentOn = (provider: string): Agent => ({
  ...{ id: "agent", title: "Agent", provider, account: "system" },
  ...{ orchestrator: "orca", canStop: false, canOpen: true },
  ...{ updatedAt: "2026-01-01", status: "done" },
});

test("The commands for Claude and Codex are those of before", async () => {
  for (const [provider, model, effort] of [
    ["claude", "claude-opus-5-5[1m]", "high"],
    ["codex", "gpt-5.6-sol", "xhigh"],
  ] as const) {
    const { asked, orca } = asking();
    const [source] = (await orca.inventory())!.projects;
    const list = ["account", "list", "--agent", provider];
    const commands = async (act: () => Promise<unknown>) => {
      asked.length = 0;
      await act();
      return asked;
    };
    const chosen = input({ provider, model, reasoning: effort });
    assert.deepEqual(
      await commands(() =>
        orca.launch(source, "origin/main", "ducky/one", chosen),
      ),
      [
        list,
        [
          ...["worktree", "create", "--repo", "id:repo-1", "--name", "one"],
          ...["--branch", "ducky/one", "--base-branch", "origin/main"],
          ...["--no-parent", "--agent", provider, "--surface", "chat"],
          ...["--model", model, "--effort", effort],
          ...["--prompt", "$dstack:auto Do it."],
        ],
        list,
      ],
    );
    assert.deepEqual(
      await commands(() =>
        orca.launchIn("/work", input({ provider }), async () => {}),
      ),
      [
        list,
        [
          ...["agent", "launch", "--agent", provider],
          ...["--worktree", "path:/work", "--surface", "chat"],
          ...["--prompt", "$dstack:auto Do it."],
        ],
        list,
      ],
    );
    assert.deepEqual(
      await commands(() =>
        orca.send(agentOn(provider), "Go on.", async () => {}),
      ),
      [list, ["agent", "send", "orca_session_id:agent", "Go on."], list],
    );
    assert.deepEqual(await commands(() => orca.accounts(provider)), [list]);
    assert.deepEqual(await commands(() => orca.models(provider, "system")), [
      ["agent", "models", "--agent", provider],
    ]);
  }
});
