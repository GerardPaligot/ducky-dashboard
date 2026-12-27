import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chatJobs, chatPrompt } from "./chat.ts";
import { opinionMessage } from "./designs.ts";
import { globalPrompt, launchPrompt } from "./launch.ts";
import { afterPush, publishLabel, publishPrompt } from "./publish.ts";
import { type LaunchRequest } from "./schema/launch.ts";
import { canPost, profileOf, profiles } from "./schema/profiles.ts";
import { type Unsent } from "./schema/publish.ts";
import { type Snapshot } from "./schema/snapshot.ts";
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

// Every message that Ducky can send to an agent, by name.
function messages() {
  const uuid = "11111111-1111-4111-8111-111111111111";
  const revision = "a".repeat(40);
  const url = "https://github.com/example/app/pull/13";
  const project = {
    ...{ id: uuid, name: "App", repository: "example/app", sourceId: "/app" },
    ...{ workspaceId: "/app", workspaceName: "Main" },
    tasks: { tracker: "github" as const },
  };
  const data: Snapshot = {
    ...{ agents: [], errors: {}, issues: [], tasks: [], projects: [project] },
    findings: [{ url, open: [5], requestId: uuid }],
    prs: [
      {
        ...{ number: 13, title: "Title", url, branch: "topic" },
        ...{ baseRefName: "main", headRefOid: revision, review: "unknown" },
      },
    ],
  };
  const all = new Map<string, string>([
    ["publish, new", publishPrompt(work, false)],
    ["publish, draft", publishPrompt({ ...work, taskId: "42" }, true)],
    ["publish, open", publishPrompt({ ...work, prNumber: 13 }, false)],
    ["opinion", opinionMessage("design.md", "opinion.md")],
  ]);
  for (const { id: profile } of profiles) {
    if (chatJobs.includes(profile)) {
      for (const issues of [true, false])
        all.set(
          `${profile}, ${issues ? "issues" : "no issues"}`,
          chatPrompt(
            project,
            { bot: { id: uuid, instructions: "" }, instructions: "" },
            issues,
            profile,
          ),
        );
      continue;
    }
    const base = { profile, provider: "codex" as const, instructions: "" };
    const launch = (more: Partial<LaunchRequest>, undecided?: boolean) =>
      launchPrompt(
        {
          ...{ requestId: uuid, projectId: uuid, orchestrator: "paseo" },
          ...{ ...base, ...more },
        },
        data,
        undecided,
      );
    const pull = { prNumber: 13, revision };
    for (const [place, more] of Object.entries({
      new: {},
      reused: { existingAgentId: "agent" },
      shared: { worktreeId: "/topic" },
    }))
      all.set(`${profile}, ${place}`, launch({ ...pull, ...more }));
    if (canPost(profile)) {
      const comments = { account: "robot", audience: "public" } as const;
      all.set(`${profile}, posts`, launch({ ...pull, comments }));
    }
    if (profileOf(profile).shares)
      all.set(`${profile}, undecided`, launch(pull, true));
    if (profileOf(profile).requiresPR) continue;
    all.set(`${profile}, task`, launch({ taskId: "example/app#12" }));
    all.set(
      `${profile}, global`,
      globalPrompt({ ...base, requestId: uuid, orchestrator: "paseo" }),
    );
    for (const design of [
      { kind: "write", format: "Short." },
      { kind: "follow" },
      { kind: "without" },
      { kind: "challenge", version: "a".repeat(64) },
    ] as const)
      all.set(
        `${profile}, ${design.kind}`,
        launch({ taskId: "example/app#12", design }),
      );
  }
  return all;
}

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
  const permitted = names((text) => permitsPush(text.replace(afterPush, "")));
  assert.deepEqual(permitted, [
    ...["publish, new", "publish, draft", "publish, open"],
    ...["new", "reused", "shared"].map((place) => "review-fixer, " + place),
    ...["new", "reused", "shared"].map((place) => "conflict-fixer, " + place),
    ...["new", "reused", "shared"].map((place) => "findings-fixer, " + place),
    ...["new", "reused", "shared"].map((place) => "final-fixer, " + place),
  ]);
  assert.deepEqual(
    names((text) => text.includes(afterPush)),
    permitted,
  );
});

test("The rule after a push ends every wait that has no run", () => {
  const [, rule] = afterPush.split("\n");
  for (const part of [
    /gh pr view NUMBER --json headRefOid,mergeable/,
    /UNKNOWN, or is about another head .* one minute at most/,
    /has a run for your commit, wait for its result, also when conflicts come/,
    /With conflicts and no run, do not wait for CI, do not run every test here instead, and do not solve the conflicts without a permission/,
    // Some projects then want every test to run on this computer.
    /Without conflicts, if there is still no run two minutes after the push, stop waiting too, and do what the instructions of this project say when CI cannot run/,
    /finish the other steps of this message, then end your turn and say that CI did not run/,
    /Never say that CI is running without the link of its run/,
  ])
    assert.match(rule, part);
});
