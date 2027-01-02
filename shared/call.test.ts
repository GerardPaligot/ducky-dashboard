import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { giveCommand, readCall, sendCall } from "./call.ts";

const key = "k".repeat(43);
const given = { command: "/a b/ducky", file: "/keys/one.header" };

test("A call gets the command and the file of its key", () => {
  const prompt = `Read with \`${readCall(key, "/api/garden/agent")}\`:\n${sendCall(key, "/api/garden/agent")}\nEnd`;
  assert.equal(
    giveCommand(prompt, key, given),
    'Read with `"/a b/ducky" ask /api/garden/agent --key "/keys/one.header"`:\n"/a b/ducky" ask /api/garden/agent --send --key "/keys/one.header"\nEnd',
  );
});

test("What is no call with this key stays", () => {
  for (const text of [
    readCall("x".repeat(43), "/api/end"),
    readCall(key, "/api/end?more=1"),
    readCall(key, "/api/end").replace("ask", "tell"),
    `ducky ask /api/end --key "${key}"`,
  ])
    assert.equal(giveCommand(text, key, given), text);
});
