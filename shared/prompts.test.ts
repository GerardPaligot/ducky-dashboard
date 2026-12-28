import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { messages } from "./prompts.fixture.ts";

// The messages of each use, in every place where it can start, as they were before a bot
// had a kind. To change a prompt on purpose, put the new value that the failure shows.
const before: Record<string, string> = {
  architect: "d82e2155efece815",
  "architecture-reviewer": "8281c4882b8c79ac",
  auto: "d67a90a99bd36ffb",
  challenger: "85e38f007feb7e41",
  "ci-fixer": "4d75a2bb7c2bd9c5",
  "conflict-fixer": "0b0b2dea7ffbe9ca",
  custom: "a7e20344e05b49ed",
  "final-checker": "17ae3661e348ef37",
  "final-fixer": "4aa91c9b6a5d663b",
  "findings-fixer": "ad268158444851f9",
  investigator: "29710aea1fef6755",
  opinion: "405c845dba278927",
  "perf-improver": "10e7a1c869fd33a0",
  "perf-reviewer": "dd7d1d8c07c75063",
  "project-chat": "bda268b6413c34e3",
  "project-lead": "9b5161ab5798f7d8",
  publish: "e1fe65baf42ed88a",
  "review-fixer": "be81b1c93f395991",
  reviewer: "e2f357acbafe1c83",
  simplifier: "fcb16aad8e711585",
  tester: "e6b67bb6bc9778c8",
};

// The uses that came with the kinds.
const added = {
  "code-simplifier": "375e8269b94fe2e4",
  "docs-reviewer": "3094f70338eb9d6c",
  "docs-updater": "71d0e44f84cafb47",
  "docs-writer": "967c86fa0d54c1c8",
};

// The uses that unblock an agent of a plan.
const unblocking = {
  "block-checker": "7ee649fcb495e4e0",
  "block-fixer": "82adb2d8d91dc2cc",
};

// The use that learns from the reviews.
const learning = { "lesson-finder": "27a1590f5295ebaa" };

// The uses that came with the Guardian.
const guarding = {
  "security-finder": "d48f02585752e050",
  "security-fixer": "27641005ffd63c92",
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
    ...{ ...before, ...added, ...unblocking, ...learning, ...guarding },
  });
});
