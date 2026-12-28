import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { messages } from "./prompts.fixture.ts";

// The messages of each use, in every place where it can start, as they were before a bot
// had a kind. To change a prompt on purpose, put the new value that the failure shows.
const before: Record<string, string> = {
  architect: "75e0926fd5d4020a",
  "architecture-reviewer": "8281c4882b8c79ac",
  auto: "16b4e4204f2cafb0",
  challenger: "17ca919e8703efcc",
  "ci-fixer": "4d75a2bb7c2bd9c5",
  "conflict-fixer": "acb202110f35cb4f",
  custom: "57bc50d2dea1544c",
  "final-checker": "e76b1efc78ffc425",
  "final-fixer": "1ef383ca93ae8fe4",
  "findings-fixer": "ffef298bdee8b677",
  investigator: "66655c15c0307426",
  opinion: "405c845dba278927",
  "perf-improver": "4b8bb2098725dad2",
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
  "code-simplifier": "7d993f626177aad5",
  "docs-reviewer": "3094f70338eb9d6c",
  "docs-updater": "8949c0408992af4d",
  "docs-writer": "7c2ee406168125cc",
};

// The uses that unblock an agent of a plan.
const unblocking = {
  "block-checker": "c64e6433901d4d19",
  "block-fixer": "82adb2d8d91dc2cc",
};

// The conversation of a task, where the final checks, the looks and the checks of a result
// are messages.
const talking = {
  "task-lead": "8160bc024ad3122d",
  "result-checker": "604c215cf7e3688c",
};

// The use that learns from the reviews.
const learning = { "lesson-finder": "27a1590f5295ebaa" };

// The uses that came with the Guardian.
const guarding = {
  "security-finder": "01f5b7da0d8c7164",
  "security-fixer": "e33676e61cd66fae",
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
    ...guarding,
  });
});
