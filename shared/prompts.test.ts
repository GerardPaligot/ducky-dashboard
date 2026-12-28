import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { messages } from "./prompts.fixture.ts";

// The messages of each use, in every place where it can start, as they were before a bot
// had a kind. To change a prompt on purpose, put the new value that the failure shows.
const before: Record<string, string> = {
  architect: "c06d3e601f8ff18f",
  "architecture-reviewer": "8281c4882b8c79ac",
  auto: "0d46bf1706482db8",
  challenger: "9256657a068e3b56",
  "ci-fixer": "ec5f4d593a5e03e0",
  "conflict-fixer": "fdeb5413c05fce71",
  custom: "797b9ed416513a1f",
  "final-checker": "e76b1efc78ffc425",
  "final-fixer": "b7f404e3e513c913",
  "findings-fixer": "62e33b5251cc5242",
  investigator: "099369f373fcd967",
  opinion: "405c845dba278927",
  "perf-improver": "21e5ec134626783d",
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
  "code-simplifier": "8f6124ffb850f076",
  "docs-reviewer": "3094f70338eb9d6c",
  "docs-updater": "a5f782c7da55c8fd",
  "docs-writer": "08d4b6b6cd002096",
};

// The uses that unblock an agent of a plan.
const unblocking = {
  "block-checker": "ec6799fec9026384",
  "block-fixer": "d5051fc3577a87a8",
};

// The conversation of a task, where the final checks and the looks are messages.
const talking = { "task-lead": "8160bc024ad3122d" };

// The use that learns from the reviews.
const learning = { "lesson-finder": "2c6340a283a4c597" };

// The uses that came with the Guardian.
const guarding = {
  "security-finder": "0d1a9ddb1d0d8122",
  "security-fixer": "78ce38083a46ac19",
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
