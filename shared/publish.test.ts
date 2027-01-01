import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { nameRule } from "./branches.ts";
import { fixRules } from "./local.ts";
import {
  detailsIfOpen,
  detailsToOpen,
  detailsToUpdate,
  projectFirst,
} from "./project-first.ts";
import { promptLimit } from "./schema/launch.ts";
import { publishRequest } from "./schema/publish.ts";
import { messages, rareMessages, work } from "./prompts.fixture.ts";
import {
  afterPush,
  fillStack,
  publishLabel,
  publishPrompt,
} from "./publish.ts";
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
  // These rules speak of a push too, so none is a proof of the permission.
  [afterPush(), projectFirst, detailsToOpen, detailsIfOpen, detailsToUpdate]
    .reduce((left, rule) => left.replace(rule, ""), text)
    .replace(/\b(the|a|your|this) push\b/gi, "")
    .split(/(?<=[.:])\s/)
    .some(
      (sentence) =>
        /\bpush\b/i.test(sentence) &&
        !/\b(not|never|without|stop)\b|\bpush nothing\b|^If you push,/i.test(
          sentence,
        ),
    );

test("A pull request on top of another one opens against its branch", () => {
  const below = { number: 12, branch: "lower" };
  const asked = publishPrompt({ ...work, below }, false);
  const filled = fillStack(publishPrompt(work, false), { ...work, below });
  for (const text of [asked, filled]) {
    assert.match(text, /open the pull request against `lower`/);
    assert.match(text, /alone: `Merge #12 first\.`$/);
    // The default branch keeps its name, and nobody may push to it.
    assert.match(text, /push to the default branch `develop`/);
    assert.doesNotMatch(text, /against `develop`|default branch `lower`/);
  }
  const push = publishPrompt({ ...work, below, prNumber: 13 }, false);
  assert.doesNotMatch(push, /lower|Merge #12/);
});

test("A message that does not say once what it opens against is not sent", () => {
  const below = { number: 12, branch: "lower" };
  const once = publishPrompt(work, false);
  for (const text of ["Open the pull request.", once + once])
    assert.throws(() => fillStack(text, { ...work, below }), /say once/);
});

test("Every message that permits a push says not to wait for CI with conflicts", () => {
  const all = messages();
  const names = (has: (text: string) => boolean) =>
    [...all].filter(([, text]) => has(text)).map(([name]) => name);
  const permitted = names(permitsPush);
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

test("Every message that permits a push names both branches, and pushes only to the one of the code service", () => {
  const remote = "fix/alex/round-total";
  for (const [name, text] of messages(undefined, undefined, remote)) {
    if (!permitsPush(text)) continue;
    assert.ok(
      text.includes("Push with `git push origin HEAD:refs/heads/" + remote),
      name,
    );
    for (const wrong of [
      /git push[^`]*topic/,
      /only to `topic`/,
      /push (it |them )?to `topic`/,
      /head is `topic`/,
    ])
      assert.doesNotMatch(text, wrong, name);
  }
  const rules = fixRules({ revision: "a" }, "topic", "example/app");
  assert.match(rules, /only to `<branch on the code service>` on origin/);
  assert.doesNotMatch(rules, /only to `topic`/);
});

test("Each agent that opens a pull request can ask for the name of its branch", () => {
  const rare = rareMessages();
  for (const [text, repository] of [
    [publishPrompt({ ...work, asks: true }, false), work.repository],
    [rare.get("repair")!, "example/app"],
    [rare.get("rules")!, "example/app"],
  ]) {
    assert.ok(text.includes(nameRule(repository)));
    assert.match(text, /under the one name that the rules below give/);
    assert.match(
      text,
      /Open the pull request from the branch that you pushed: add `--head <branch>` to `gh pr create`\. <branch> is the name in `push`/,
    );
    assert.match(
      text,
      /no open pull request .*has the branch that you push to/,
    );
  }
  // Nobody asks for the name of a branch that Ducky did not make, or that has its pull request.
  for (const text of [
    publishPrompt(work, false),
    publishPrompt({ ...work, asks: true, prNumber: 13 }, false),
  ])
    assert.doesNotMatch(text, /<key of the branch>/);
});

test("Only the message for a new pull request speaks of work that is already on origin", () => {
  const said = /already be on origin\. Then keep the branch that it has there/;
  const sends = /send its name to Ducky .* also when the project has no rule/;
  assert.match(publishPrompt(work, false), said);
  assert.doesNotMatch(publishPrompt(work, false), sends);
  const asks = { ...work, asks: true as const };
  for (const part of [said, sends])
    assert.match(publishPrompt(asks, false), part);
  for (const given of [work, asks])
    assert.doesNotMatch(
      publishPrompt({ ...given, prNumber: 13 }, false),
      /already be on origin|no rule for names/,
    );
});

test("The longest message for a new pull request still fits", () => {
  const text = publishPrompt(
    {
      ...{ ...work, repository: "o".repeat(29) + "/" + "r".repeat(30) },
      ...{ asks: true, taskId: "42", branch: "ducky/" + "a".repeat(39) },
      reviewed: { summary: "s".repeat(3000) },
    },
    false,
  );
  assert.ok(text.length < promptLimit.project, `${text.length} characters`);
  // What Ducky accepts.
  assert.ok(publishRequest.shape.prompt.safeParse(text).success);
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
