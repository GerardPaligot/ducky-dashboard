import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  onlyCurl,
  postThere,
  postToSame,
  readCall,
  sameCall,
  sendCall,
  withCommand,
} from "./call.ts";

const key = "k".repeat(43);
const to = { address: "http://127.0.0.1:4000", key };
const given = { command: "/a b/ducky", file: "/keys/one.header" };
const header = `curl -sS -H "Authorization: Bearer ${key}"`;
const json = '-H "Content-Type: application/json"';
const url = "http://127.0.0.1:4000/api/garden/agent";

const calls = {
  read: [readCall(to, "/api/garden/agent"), `${header} ${url}`],
  after: [
    sendCall(to, "/api/garden/agent", "after"),
    `${header} ${url} ${json} --data @-`,
  ],
  before: [
    sendCall(to, "/api/garden/agent", "before"),
    `${header} ${json} --data @- ${url}`,
  ],
  around: [
    sendCall(to, "/api/garden/agent", "around"),
    `${header} ${json} ${url} --data @-`,
  ],
};

test("Each order has its text, and becomes the command", () => {
  for (const [order, [call, expected]] of Object.entries(calls)) {
    assert.equal(call, expected);
    const send = order === "read" ? "" : " --send";
    const command = `"/a b/ducky" ask /api/garden/agent${send} --key "/keys/one.header"`;
    assert.equal(
      withCommand(`Ask with \`${call}\`:\n${call}\nEnd`, key, given),
      `Ask with \`${command}\`:\n${command}\nEnd`,
    );
  }
});

test("The sentences that name no call change with one, and only then", () => {
  const sentences = [sameCall, postToSame, postThere, onlyCurl].join("\n");
  assert.equal(withCommand(sentences, key, given), sentences);
  const [, ...changed] = withCommand(
    `${calls.read[0]}\n${sentences}`,
    key,
    given,
  ).split("\n");
  assert.deepEqual(changed, [
    "the same command and `--send`",
    "with the same command and `--send`",
    "with the same command and `--send`",
    "the command of Ducky",
  ]);
});

test("What is no call of this key stays", () => {
  const same = [
    readCall({ ...to, key: "x".repeat(43) }, "/api/end"),
    readCall({ ...to, address: "http://example.com:4000" }, "/api/end"),
    readCall({ ...to, address: "https://127.0.0.1:4000" }, "/api/end"),
    // Something that the command would lose.
    `${calls.read[0]} -o file`,
    `${calls.read[0]}?more=1`,
    `${calls.after[0]} ${url}`,
    `${header} ${url} --data @-`,
    `${header} ${json} ${url}`,
    `${header} ${json}`,
    `curl -v -H "Authorization: Bearer ${key}" ${url}`,
  ];
  for (const call of same) assert.equal(withCommand(call, key, given), call);
});
