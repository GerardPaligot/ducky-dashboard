import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setWays } from "../services/ways.ts";
import { runNothing } from "./final.ts";
import { lists, messages, rareMessages } from "./prompts.fixture.ts";

// What every installation used before the launcher was a setting.
setWays({ asana: { kind: "launcher", skill: "asana-cli" } });

// The messages of each use, in every place where it can start, as they were before a bot
// had a kind. To change a prompt on purpose, put the new value that the failure shows.
const before: Record<string, string> = {
  architect: "59e962ffa8562c26",
  "architecture-reviewer": "272b3e52ad0bc87e",
  auto: "d78c3f240ddd2f68",
  challenger: "ea82212a774594c9",
  "ci-fixer": "ec5f4d593a5e03e0",
  "conflict-fixer": "2661f2cf1f34764f",
  custom: "613f724799a9ac7d",
  "final-checker": "86b76d00427c13e0",
  "final-fixer": "9d8484cf1f782cfc",
  "findings-fixer": "0f23c738a6873be7",
  investigator: "65a4f827b4e260f6",
  opinion: "405c845dba278927",
  "perf-improver": "0521dddc13836e63",
  "perf-reviewer": "dd7d1d8c07c75063",
  "project-chat": "13c6810fc4dc5eb3",
  "project-lead": "9b5161ab5798f7d8",
  publish: "e41e88cca9c250b5",
  "review-fixer": "a0d06fd9fb1beef4",
  reviewer: "e2f357acbafe1c83",
  simplifier: "fcb16aad8e711585",
  tester: "e6b67bb6bc9778c8",
};

// The uses that came with the kinds.
const added = {
  "code-simplifier": "4d11286d2b336fdb",
  "docs-reviewer": "3094f70338eb9d6c",
  "docs-updater": "dd8feb342eec1353",
  "docs-writer": "2c1da660a45a55e2",
};

// The uses that unblock an agent of a plan.
const unblocking = {
  "block-checker": "d5e7bee0ce0b602b",
  "block-fixer": "f2de0cb1179a11ee",
};

// The conversation of a task, where the final checks, the looks and the checks of a result
// are messages.
const talking = {
  "task-lead": "ae8f079b3d8faf0b",
  "result-checker": "b1f3c5faf996ac97",
};

// The message about a design, in the same conversation.
const approving = { "design-checker": "559bcd090b8fb12e" };

// The use that learns from the reviews.
const learning = { "lesson-finder": "a7ea8c79ff54c0e8" };

// The use that looks for what to clean. Ducky adds its method at the start.
const cleaning = { "cleanup-finder": "7fae74f4c4028e2f" };

// The uses that came with the Guardian.
const guarding = {
  "security-finder": "bd2f96c734802d8d",
  "security-fixer": "80e9b1ebbe657809",
  "security-reviewer": "27fd461c2d748995",
};

// The use that came with the Designer.
const looking = { "interface-reviewer": "8ca5d3441004c0b7" };

// The second use of the Tester.
const breaking = { "test-checker": "200f80fcab44cb2c" };

// The second use of the Challenger on a task.
const evaluating = { "idea-evaluator": "ad37c9492b160571" };

// The uses for the principles and the goals of a project. Ducky adds their method at the start.
const choosing = {
  "compass-finder": "2127d9c1c462fa81",
  "compass-tester": "ac0ee1a144789eac",
  "compass-writer": "f35e22ec522f8c0a",
};

test("The prompt of each use stays as the owner knows it", () => {
  const uses: Record<string, unknown[]> = {};
  for (const message of messages())
    (uses[message[0].split(",")[0]] ??= []).push(message);
  const digests = Object.fromEntries(
    Object.entries(uses).map(([use, texts]) => [
      use,
      createHash("sha256")
        .update(JSON.stringify(texts))
        .digest("hex")
        .slice(0, 16),
    ]),
  );
  assert.deepEqual(digests, {
    ...{ ...before, ...added, ...unblocking, ...talking, ...learning },
    ...{ ...guarding, ...approving, ...looking, ...breaking, ...choosing },
    ...{ ...evaluating, ...cleaning },
  });
});

const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

// Everything that an agent reads, by the list of the project, as it was before each
// service had its own folder, with the uses that came since, without `choosing`.
const everything = {
  "GitHub Issues": "97210dbfb794a270",
  "Asana project": "379aad5da4ae4c15",
  "Asana parent task": "37a63bc95151e62a",
};

test("Every message stays the same for each kind of task list", () => {
  assert.deepEqual(
    Object.fromEntries(
      lists.map((list) => [
        list.name,
        digest(
          [...messages(list), ...rareMessages(list)].filter(
            ([name]) => !(name.split(",")[0] in choosing),
          ),
        ),
      ]),
    ),
    everything,
  );
});

// The same messages for Claude, whose skills start with another mark.
test("Every message stays the same for Claude", () => {
  assert.equal(digest([...messages(lists[0], "claude")]), "0900c7bd6d303b4a");
});

// The uses that only read what others did.
const deciding = ["design-checker", "final-checker", "result-checker"];

test("Who decides about work or a design is never asked to run something", () => {
  const seen = new Set<string>();
  for (const list of lists)
    for (const [name, text] of [...messages(list), ...rareMessages(list)]) {
      const [use, place] = name.split(", ");
      // Each one is a message in the conversation of its task, so it never starts alone in a
      // worktree of other agents, or outside a project.
      if (!deciding.includes(use) || /^(global|shared)$/.test(place)) continue;
      seen.add(use);
      assert.ok(text.includes(runNothing), name);
      assert.doesNotMatch(
        text.replace(runNothing, ""),
        /run (a|the|your) (test|check|build)|temporary copy|believe no report|to run something, use/i,
        name,
      );
    }
  assert.equal(seen.size, deciding.length);
});
