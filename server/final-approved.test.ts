import "../testing/setup.ts";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  asBefore,
  checkDetails,
  checkRules,
  projectFirst,
} from "../shared/project-first.ts";
import { checkers, written } from "./final.fixture.ts";

// The final check of a workflow, whose approved prompts get this change.
async function checkOf(t: TestContext, change: (prompt: string) => string) {
  const w = await written(t);
  const { final } = w.request.workflow!;
  w.sql(
    "UPDATE workflowRuns SET record=json_set(record,'$.next.final.check.prompt',?)",
    change(final!.check.prompt),
  );
  await w.restart();
  await w.observe();
  const [{ prompt }] = checkers(w);
  return prompt;
}

test("A final check asks for what the project wants in its pull request", async (t) => {
  const prompt = await checkOf(t, (approved) => approved);
  for (const text of [projectFirst, checkDetails, checkRules])
    assert.ok(prompt.includes(text));
});

// Its fixer has no permission to publish what this check would ask for.
test("A final check that was approved before asks for nothing more", async (t) => {
  const prompt = await checkOf(t, asBefore);
  for (const text of [projectFirst, checkDetails, checkRules])
    assert.ok(!prompt.includes(text));
  assert.match(prompt, /You are the last one who looks at this work/);
});
