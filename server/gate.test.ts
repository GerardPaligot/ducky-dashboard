import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";

// No code starts an agent, writes to one or merges beside the check of who wrote the task.
// The types ask each start what it is about. This test sees what the types cannot.

const files = globSync("{server,services}/**/*.ts")
  .filter((file) => !/\.(test|fixture)\.ts$/.test(file))
  .sort();

// Without the lines that are only a comment, because one that ends with a dot can stand
// before a method.
const codeOf = (file: string) =>
  readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
    .join("\n");

const filesWith = (pattern: RegExp) =>
  files.filter((file) => pattern.test(codeOf(file)));

const ways = ["launch", "launchIn", "reply", "send"] as const;

function callsIn(code: string) {
  const found: Partial<Record<(typeof ways)[number], number>> = {};
  for (const [, name] of code.matchAll(
    /\.\s*(launch|launchIn|send|reply)\s*(?:!\s*|\?\.\s*)?\(/g,
  )) {
    const way = name as (typeof ways)[number];
    found[way] = (found[way] ?? 0) + 1;
  }
  return found;
}

test("Each start of an agent and each message to one is known here", () => {
  const one = { launch: 1, launchIn: 1, reply: 1, send: 1 };
  assert.deepEqual(
    Object.fromEntries(
      files
        .map((file) => [file, callsIn(codeOf(file))] as const)
        .filter(([, calls]) => Object.keys(calls).length),
    ),
    // A new number here needs a case in `outside-starts.test.ts`. A method that is not one
    // of a tool gets another name, never a line in this table.
    {
      "server/chats.ts": { launchIn: 1, send: 1 },
      // Between the check and the raw tool: it hands over each key as a file.
      "server/keys.ts": one,
      "server/launch-start.ts": one,
      // Inside the raw tool: it chooses the computer, and then takes its name away.
      "server/orchestrators/together.ts": {
        ...{ launch: 2, launchIn: 2, reply: 1, send: 2 },
      },
      // On the raw tool, after the check.
      "server/outside.ts": one,
      "server/publish.ts": { send: 1 },
      "server/runs.ts": { launch: 1 },
    },
  );
});

test("Nothing takes one of these methods out of a tool", () => {
  const tool = String.raw`(?:await\s+)?(?:\w+\.)*(?:orchestrator\b|tool\b|toolOf\(|orchestrators\b)`;
  const taken = new RegExp(
    String.raw`\{[^{}]*\b(?:${ways.join("|")})\b[^{}]*\}\s*=\s*${tool}`,
  );
  assert.ok(taken.test("const { send } = tool;"));
  assert.ok(taken.test("const { id, launch: go } = services.orchestrators[0]"));
  assert.ok(!taken.test("const { id } = tool;"));
  assert.deepEqual(filesWith(taken), []);
});

test("Only one file merges, and only one names the command", () => {
  assert.deepEqual(filesWith(/\bmergePull\s*\(/), [
    "server/merge.ts",
    // Its type, and how each service does it.
    "server/sources/roles.ts",
    "services/github/merges.ts",
    "services/sample/server.ts",
  ]);
  assert.deepEqual(filesWith(/"pr"[\s,]*"merge"/), [
    "services/github/merges.ts",
  ]);
});

test("Only the start of Ducky gets the raw tools", () => {
  // It is optional in a service, so its call always has one of these signs.
  assert.deepEqual(filesWith(/\.agents\s*(!|\?\.)\s*\(/), ["server/index.ts"]);
});
