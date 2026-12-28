import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { messages } from "./prompts.fixture.ts";

// The messages of each use, in every place where it can start, as they were before a bot
// had a kind. To change a prompt on purpose, put the new value that the failure shows.
const before: Record<string, string> = {
  architect: "8fb7202185cb164d",
  "architecture-reviewer": "8281c4882b8c79ac",
  auto: "fb5508c0efbb361e",
  challenger: "e78b699f2c40138e",
  "ci-fixer": "4d75a2bb7c2bd9c5",
  "conflict-fixer": "acb202110f35cb4f",
  custom: "0536b5b13dd9622f",
  "final-checker": "e76b1efc78ffc425",
  "final-fixer": "1ef383ca93ae8fe4",
  "findings-fixer": "ffef298bdee8b677",
  investigator: "b07eaacb76065a93",
  opinion: "405c845dba278927",
  "perf-improver": "ac5950f6a45e1642",
  "perf-reviewer": "dd7d1d8c07c75063",
  "project-chat": "bda268b6413c34e3",
  "project-lead": "9b5161ab5798f7d8",
  publish: "905ebb74623cc687",
  "review-fixer": "8eef9f199aa44e5e",
  reviewer: "e2f357acbafe1c83",
  simplifier: "fcb16aad8e711585",
  tester: "e6b67bb6bc9778c8",
};

// The uses that came with the kinds.
const added = {
  "code-simplifier": "78e875f006d2fce0",
  "docs-reviewer": "3094f70338eb9d6c",
  "docs-updater": "8949c0408992af4d",
  "docs-writer": "ac0422ea14237ac7",
};

// The uses that unblock an agent of a plan.
const unblocking = {
  "block-checker": "ff19f1c11980f126",
  "block-fixer": "a12a54c98229b7e2",
};

// The conversation of a task, where the final checks and the looks are messages.
const talking = { "task-lead": "a70fb79f977d1313" };

// The message about a design, in the same conversation.
const approving = { "design-checker": "b47509fdbc6a7c4a" };

// The use that learns from the reviews.
const learning = { "lesson-finder": "95db7f413d35dceb" };

// The uses that came with the Guardian.
const guarding = {
  "security-finder": "d431ae9eb437b41c",
  "security-fixer": "df15b355df37427c",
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
