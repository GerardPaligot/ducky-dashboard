import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentName, chatName, isNamed } from "./names.ts";

const bot = { name: "Reviewer" };
const asana = (title: string) =>
  agentName({ taskId: "1200000000000001", title, bot, profile: "reviewer" });

test("An agent has its task first, then its bot", () => {
  const about = { bot, profile: "reviewer" } as const;
  assert.equal(
    agentName({ ...about, taskId: "example/app#137", prNumber: 138 }),
    "#137 · Reviewer",
  );
  assert.equal(asana("Fix the login"), "Fix the login · Reviewer");
  assert.equal(agentName({ ...about, prNumber: 138 }), "PR #138 · Reviewer");
  assert.equal(agentName(about), "Reviewer");
});

test("A repair of the default branch says so, also in the steps on its pull request", () => {
  const repair = "c".repeat(40);
  assert.equal(
    agentName({ repair, bot: { name: "Builder" }, profile: "auto" }),
    "Fix main · Builder",
  );
  assert.equal(
    agentName({ repair, prNumber: 138, bot, profile: "reviewer" }),
    "Fix main · Reviewer",
  );
});

test("An agent without a bot has the name of its job", () => {
  assert.equal(
    agentName({ taskId: "example/app#137", profile: "ci-fixer" }),
    "#137 · Fix CI",
  );
});

test("A long title of Asana ends at a word, after 24 characters at most", () => {
  for (const [title, name] of [
    // 24 characters, and nothing after them.
    ["Add a dark theme for all", "Add a dark theme for all"],
    // The 24 characters end with a word.
    ["Add a dark theme for all pages", "Add a dark theme for all…"],
    ["Add a dark theme preference", "Add a dark theme…"],
    ["Supercalifragilisticexpialidocious", "Supercalifragilisticexpi…"],
    ["  Two\n lines\0 ", "Two lines"],
    ["\u200B", "Asana task"],
    ["", "Asana task"],
  ])
    assert.equal(asana(title), name + " · Reviewer");
});

test("A cut never breaks an emoji", () => {
  const family = "👩‍👩‍👧";
  assert.equal(asana(family.repeat(30)), family.repeat(24) + "… · Reviewer");
});

test("A name is the same with the characters that Orca takes out", () => {
  const name = '- The "big"  🦆\u200B duck';
  assert.equal(chatName({ name }), '- The "big" 🦆 duck');
  assert(isNamed({ title: chatName({ name }) }, name));
  assert(!isNamed({ title: "Duck" }, name));
});
