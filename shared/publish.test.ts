import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { messages, work } from "./prompts.fixture.ts";
import { afterPush, publishLabel, publishPrompt } from "./publish.ts";
import { type Unsent } from "./schema/publish.ts";
import { taskReferences } from "./tasks.ts";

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
  assert.deepEqual(taskReferences(asana!), ["42"]);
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

// Whether a sentence tells the agent to push: not one that forbids it, speaks of "the
// push" or says what to do in case of one.
const permitsPush = (text: string) =>
  text
    .replace(/\b(the|a|your|this) push\b/gi, "")
    .split(/(?<=[.:])\s/)
    .some(
      (sentence) =>
        /\bpush\b/i.test(sentence) &&
        !/\b(not|never|without|stop)\b|^If you push,/i.test(sentence),
    );

test("Every message that permits a push says not to wait for CI with conflicts", () => {
  const all = messages();
  const names = (has: (text: string) => boolean) =>
    [...all].filter(([, text]) => has(text)).map(([name]) => name);
  // The rule speaks of a push too, so it is not a proof of the permission.
  const permitted = names((text) => permitsPush(text.replace(afterPush(), "")));
  assert.deepEqual(permitted, [
    ...["publish, new", "publish, draft", "publish, open"],
    ...["new", "reused", "shared"].map((place) => "docs-updater, " + place),
    ...["new", "reused", "shared"].map((place) => "review-fixer, " + place),
    ...["new", "reused", "shared"].map((place) => "conflict-fixer, " + place),
    ...["new", "reused", "shared"].map((place) => "findings-fixer, " + place),
    ...["new", "reused", "shared"].map((place) => "final-fixer, " + place),
  ]);
  assert.deepEqual(
    names((text) => text.includes(afterPush())),
    permitted,
  );
});

test("The rule after a push ends every wait that has no run", () => {
  const [, rule] = afterPush().split("\n");
  for (const part of [
    /gh pr view NUMBER --json headRefOid,mergeable/,
    /UNKNOWN, or is about another head .* one minute at most/,
    /has a run for your commit, wait for its result, also when conflicts come/,
    /conflicts come meanwhile. Ask GitHub once a minute at most/,
    /With conflicts and no run, do not wait for CI, do not run every test here instead, and do not solve the conflicts without a permission/,
    // Some projects then want every test to run on this computer.
    /Without conflicts, if there is still no run two minutes after the push, stop waiting too, and do what the instructions of this project say when CI cannot run/,
    /finish the other steps of this message, then end your turn and say that CI did not run/,
    /Never say that CI is running without the link of its run/,
  ])
    assert.match(rule, part);
});
