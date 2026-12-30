import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { globalPrompt } from "../shared/launch.ts";
import { type GlobalRequest } from "../shared/schema/runs.ts";
import { memory } from "./repositories.fixture.ts";
import { fixture, serve } from "./worktrees.fixture.ts";

type Server = Awaited<ReturnType<typeof serve>>;

// A run on this task, in the project that the owner chose.
async function start(
  s: Server,
  sourceId: string,
  more: Partial<GlobalRequest> = {},
) {
  const run: GlobalRequest = {
    ...{ requestId: crypto.randomUUID(), orchestrator: "paseo" },
    ...{ provider: "codex", profile: "auto", instructions: "Look at it." },
    ...more,
  };
  const prompt = globalPrompt(run);
  const body = { type: "start", ...run, prompt, sourceId };
  const { status, body: answer } = await s.post("action", body);
  return [status, answer.error];
}

test("A chosen project gives a run its default branch, and never takes the task of another", async (t) => {
  const f = fixture();
  memory.setDefault(f.root, "trunk");
  const s = await serve(t, f);
  assert.deepEqual(await start(s, "/other", { taskId: "42" }), [
    409,
    "This task now belongs to another project. Check the account, then start again.",
  ]);
  assert.equal(f.state.writes.length, 0);
  assert.deepEqual(await start(s, f.root), [200, undefined]);
  const args = f.state.writes.flat();
  assert.equal(args[args.indexOf("--base") + 1], "origin/trunk");
});

test("No run evaluates an idea, because nothing would keep its answer", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  const [status, error] = await start(s, f.root, { profile: "idea-evaluator" });
  assert.equal(status, 400);
  assert.match(error, /from its project/);
  assert.equal(f.state.writes.length, 0);
});

test("A chosen project needs an origin that Git can read, and a tool that it uses", async (t) => {
  const f = fixture();
  const s = await serve(t, f);
  await s.get("snapshot");
  const [git, away] = [join(f.root, ".git"), join(f.root, ".away")];
  renameSync(git, away);
  const [status, error] = await start(s, f.root);
  assert.equal(status, 502);
  assert.match(error, /^Git could not read the GitHub address.* Try again\.$/);
  renameSync(away, git);

  const changed = await s.post("projects/services", {
    ...{ projectId: s.projectId, tools: ["orca"] },
    tasks: { tracker: "asana", kind: "project", id: "7" },
  });
  assert.equal(changed.status, 200, changed.body.error);
  const refused = await start(s, f.root);
  assert.equal(refused[0], 409);
  assert.match(refused[1], /^This project does not use Paseo/);
  assert.equal(f.state.writes.length, 0);
});
