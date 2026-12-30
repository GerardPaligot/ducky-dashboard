import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { launchPrompt } from "../shared/launch.ts";
import { type LaunchRequest } from "../shared/schema/launch.ts";
import { profiles } from "../shared/schema/profiles.ts";
import { taskId, world } from "./workflows.fixture.ts";

// "final-checker" and "final-fixer" only start from a workflow, which stops at a fork.
const uses = profiles.filter(
  (p) => p.requiresPR && !["final-checker", "final-fixer"].includes(p.id),
);

for (const { fork, id: profile } of uses)
  test(`${profile} on a fork: ${fork}`, async (t) => {
    const w = await world(t, { on: false });
    const first = { ...w.approved(), workflow: undefined };
    await w.launch(first);
    w.write(first);
    w.state.listed = true;
    for (const isCrossRepository of [true, undefined]) {
      w.openPull(first, { taskIds: [taskId], isCrossRepository });
      await w.observe();
      const pull = w.state.pull!;
      const request: LaunchRequest = {
        ...{ requestId: crypto.randomUUID(), orchestrator: "paseo", profile },
        ...{ projectId: w.project.id, provider: "codex", account: "codex" },
        ...{ instructions: "", prNumber: 7, revision: pull.headRefOid },
      };
      const prompt = launchPrompt(request, {
        ...{ agents: [], errors: {}, tasks: [], prs: [pull] },
        projects: [w.project],
      });
      const before = w.state.started.length;
      const { body, status } = await w.post("launch", { ...request, prompt });
      const said = JSON.stringify(body);
      assert.equal(status === 200, fork === "reads", said);
      const now = w.state.started.length;
      assert.equal(now - before, fork === "reads" ? 1 : 0, said);
      if (fork === "reads")
        assert.match(w.state.started.at(-1)!.prompt, /Run none of its code/);
    }
  });
