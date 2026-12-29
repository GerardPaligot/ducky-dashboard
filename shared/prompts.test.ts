import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { messages } from "./prompts.fixture.ts";

// The messages of each use, in every place where it can start, as they were before a bot
// had a kind. To change a prompt on purpose, put the new value that the failure shows.
const before: Record<string, string> = {
  architect: "c6af941ea9d17c86",
  "architecture-reviewer": "8281c4882b8c79ac",
  auto: "a206d323b8fca1b8",
  challenger: "0dabaf5e16c7b530",
  "ci-fixer": "ec5f4d593a5e03e0",
  "conflict-fixer": "fdeb5413c05fce71",
  custom: "33699ab525e96e4c",
  "final-checker": "e76b1efc78ffc425",
  "final-fixer": "b7f404e3e513c913",
  "findings-fixer": "62e33b5251cc5242",
  investigator: "d33a09f00c9f6203",
  opinion: "405c845dba278927",
  "perf-improver": "f9ecdd77614c7d42",
  "perf-reviewer": "dd7d1d8c07c75063",
  "project-chat": "bda268b6413c34e3",
  "project-lead": "9b5161ab5798f7d8",
  publish: "45829fce89a8f12b",
  "review-fixer": "cc5264c2c4819eb8",
  reviewer: "e2f357acbafe1c83",
  simplifier: "fcb16aad8e711585",
  tester: "e6b67bb6bc9778c8",
};

// The uses that came with the kinds.
const added = {
  "code-simplifier": "80cfa4908e052021",
  "docs-reviewer": "3094f70338eb9d6c",
  "docs-updater": "a5f782c7da55c8fd",
  "docs-writer": "f135cfa4686878aa",
};

// The uses that unblock an agent of a plan.
const unblocking = {
  "block-checker": "d5e7bee0ce0b602b",
  "block-fixer": "f2de0cb1179a11ee",
};

// The conversation of a task, where the final checks and the looks are messages.
const talking = { "task-lead": "a70fb79f977d1313" };

// The message about a design, in the same conversation.
const approving = { "design-checker": "86b8e991bde1a6b4" };

// The use that learns from the reviews.
const learning = { "lesson-finder": "05d6105a1be4bbb5" };

// The uses that came with the Guardian.
const guarding = {
  "security-finder": "875e374e220dfb1d",
  "security-fixer": "35cc0a6ef5e61139",
  "security-reviewer": "27fd461c2d748995",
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
    ...{ ...guarding, ...approving },
  });
});
