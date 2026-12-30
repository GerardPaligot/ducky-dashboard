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
  architect: "bd7f5df780accba5",
  "architecture-reviewer": "144630596464ae92",
  auto: "778835505f915dbb",
  challenger: "ff83ce46623a90fa",
  "ci-fixer": "513436410502bb56",
  "conflict-fixer": "fdeb5413c05fce71",
  custom: "9b0c84261799751e",
  "final-checker": "86b76d00427c13e0",
  "final-fixer": "b7f404e3e513c913",
  "findings-fixer": "5fa785746aa105b5",
  investigator: "cadb77ad84cb3922",
  opinion: "405c845dba278927",
  "perf-improver": "d6db8cdc5a7ddb55",
  "perf-reviewer": "5a2b7ad456819e0f",
  "project-chat": "3b1af1a0b0320314",
  "project-lead": "453bf288fb2223b8",
  publish: "45829fce89a8f12b",
  "review-fixer": "58478ca5f9de3465",
  reviewer: "55ef547a4155d4db",
  simplifier: "db16f562ad964943",
  tester: "d0b13401ba370adc",
};

// The uses that came with the kinds.
const added = {
  "code-simplifier": "37e713608725b69d",
  "docs-reviewer": "0c1a5d03c49ceefd",
  "docs-updater": "a5f782c7da55c8fd",
  "docs-writer": "0e45fe1c42a6dbc6",
};

// The uses that unblock an agent of a plan.
const unblocking = {
  "block-checker": "d5e7bee0ce0b602b",
  "block-fixer": "7c885ebfc927d377",
};

// The conversation of a task, where the final checks, the looks and the checks of a result
// are messages.
const talking = {
  "task-lead": "a1b83c80addd7fc7",
  "result-checker": "b1f3c5faf996ac97",
};

// The message about a design, in the same conversation.
const approving = { "design-checker": "559bcd090b8fb12e" };

// The use that learns from the reviews.
const learning = { "lesson-finder": "c9c56082c1f25ec1" };

// The use that looks for what to clean. Ducky adds its method at the start.
const cleaning = { "cleanup-finder": "55aa74c3b38057cf" };

// The uses that came with the Guardian.
const guarding = {
  "security-finder": "a6a92d17fb6f0f4b",
  "security-fixer": "191d0c57c94dfa2d",
  "security-reviewer": "c5a8a3f02f3b2c78",
};

// The use that came with the Designer.
const looking = { "interface-reviewer": "6da8a2028b577975" };

// The second use of the Tester.
const breaking = { "test-checker": "bc7fea2ff05ba3fb" };

// The second use of the Challenger on a task.
const evaluating = { "idea-evaluator": "cc9102fdbc1e0bea" };

// The uses for the principles and the goals of a project. Ducky adds their method at the start.
const choosing = {
  "compass-finder": "994652e6a0c1aaf9",
  "compass-tester": "55cd294211ed6ce0",
  "compass-writer": "c4ff6c1b1f47412a",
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
  "GitHub Issues": "0d6de98c93cfafa0",
  "Asana project": "174cb5640a409daf",
  "Asana parent task": "a6b2e396d939a182",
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
