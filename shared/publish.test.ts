import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { publishLabel, publishPrompt } from "./publish.ts";
import { type Unsent } from "./schema/publish.ts";
import { asanaReferences } from "./tasks.ts";

const work: Unsent = {
  repository: "Example/App",
  branch: "topic",
  base: "develop",
  files: 2,
  draft: false,
};
const lines = (extra: Partial<Unsent> = {}, draft = false) =>
  publishPrompt({ ...work, ...extra }, draft).split("\n");

test("The button names the open pull request", () => {
  assert.equal(publishLabel(work), "Open PR");
  assert.equal(publishLabel({ ...work, prNumber: 13 }), "Push to #13");
});

test("A new pull request has the line that links its task", () => {
  assert.ok(lines({ taskId: "example/app#12" }).includes("Fixes #12"));
  assert.ok(
    lines({ taskId: "example/other#12" }).includes("Fixes example/other#12"),
  );
  const asana = lines({ taskId: "42" }).find((l) => l.startsWith("Asana:"));
  // Ducky reads this line in the description to link the pull request.
  assert.deepEqual(asanaReferences(asana!), ["42"]);
  for (const text of [lines(), lines({ taskId: "42", prNumber: 13 })])
    assert.doesNotMatch(text.join("\n"), /Fixes|Asana|alone/);
});

test("The prompt allows one push to one branch after the checks", () => {
  for (const prNumber of [undefined, 13]) {
    const text = publishPrompt({ ...work, prNumber }, false);
    assert.match(text, /permission for this action only/);
    assert.match(text, /Run the checks[\s\S]*Push normally/);
    assert.match(text, /only to `topic` on origin/);
    assert.match(
      text,
      /Never force push, merge, or push to the default branch `develop`/,
    );
    assert.match(text, /Commit only your own work/);
  }
});

test("The prompt allows other pushes only where the project waits for its CI", () => {
  for (const prNumber of [undefined, 13]) {
    const text = lines({ taskId: "example/app#12", prNumber });
    const again = text.findIndex((l) => /wait for its CI after a push/.test(l));
    assert.match(
      text[again],
      /^Only if the instructions of this project say.* to the same branch, as often as those instructions allow\. Every other rule here stays, except that the pull request is then open, with your own last pushed commit as its head/,
    );
    // CI starts with the pull request, and its description has only the line above.
    if (!prNumber) assert.equal(text[again - 1], "Fixes #12");
  }
});

test("The prompt says which pull request to open or update", () => {
  assert.match(lines().join("\n"), /against `develop`, ready for review/);
  assert.match(lines({}, true).join("\n"), /against `develop`, as a draft/);
  const update = lines({ prNumber: 13 }).join("\n");
  assert.match(update, /update pull request #13/);
  assert.doesNotMatch(update, /open the pull request|draft/);
});
