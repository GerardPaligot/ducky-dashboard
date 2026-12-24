import { test } from "node:test";
import assert from "node:assert/strict";
import { launchPrompt } from "./launch.ts";
import { profiles, type ProfileId, type Snapshot } from "./schema.ts";

const projectId = "11111111-1111-4111-8111-111111111111";
const data: Snapshot = {
  agents: [],
  tasks: [],
  prs: [],
  issues: [],
  errors: {},
  projects: [
    {
      id: projectId,
      name: "App",
      repository: "example/app",
      sourceId: "/app",
      workspaceId: "/app",
      workspaceName: "Base",
      tasks: { tracker: "github" },
    },
  ],
};
const prompt = (profile: ProfileId, worktreeId?: string) =>
  launchPrompt(
    {
      requestId: projectId,
      orchestrator: "paseo",
      projectId,
      profile,
      provider: "codex",
      prNumber: 7,
      revision: "a".repeat(40),
      instructions: "",
      worktreeId,
    },
    data,
  );

test("The prompt of a shared worktree protects the work of the others", () => {
  for (const { id } of profiles) {
    const text = prompt(id, "/topic");
    assert.match(text, /This worktree is shared with other agents/, id);
    assert.doesNotMatch(text, /isolated|check it out|\/topic/, id);
    const fixes = ["auto", "ci-fixer", "review-fixer", "custom"].includes(id);
    assert.equal(/Commit on that branch/.test(text), fixes, id);
    assert.equal(/Do not change its branch/.test(text), !fixes, id);
  }
  assert.match(
    prompt("review-fixer", "/topic"),
    /Work in this worktree\. Never reset[\s\S]*Never force push/,
  );
});

test("The prompt of a new worktree says nothing about sharing", () => {
  for (const { id } of profiles)
    assert.doesNotMatch(prompt(id), /shared with|that branch/, id);
  assert.match(
    prompt("reviewer"),
    /isolated worktree starts at origin\/HEAD of example\/app[\s\S]*check it out detached/,
  );
  assert.match(prompt("review-fixer"), /new clean, isolated detached worktree/);
});

test("The prompt of a comparison names the commit where both agents start", () => {
  const commit = "b".repeat(40);
  const text = launchPrompt(
    {
      requestId: projectId,
      orchestrator: "paseo",
      projectId,
      taskId: "42",
      profile: "auto",
      provider: "codex",
      instructions: "",
      comparison: { id: projectId, commit },
    },
    data,
  );
  assert.match(
    text,
    new RegExp(`worktree starts at commit ${commit} of example/app\\.`),
  );
  assert.doesNotMatch(text, /origin\/HEAD/);
});
