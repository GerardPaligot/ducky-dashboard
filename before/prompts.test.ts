import "../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCall, sameCall, sendCall } from "../shared/call.ts";
import { asCommand, asCurl } from "./prompts.ts";

const key = "<key of this task>";
const header = `curl -sS -H "Authorization: Bearer ${key}"`;
const json = '-H "Content-Type: application/json"';
const at = (path: string) => `<address of Ducky>${path}`;

// Each form that a prompt from before can have, with the one of now.
const calls = [
  [`${header} ${at("/api/check")}`, readCall(key, "/api/check")],
  [`${header} ${json} --data @- ${at("/api/end")}`, sendCall(key, "/api/end")],
  [
    `${header} ${json} ${at("/api/branch")} --data @-`,
    sendCall(key, "/api/branch"),
  ],
  [
    `${header} ${at("/api/review")} ${json} --data @-`,
    sendCall(key, "/api/review"),
  ],
];

test("A prompt from before gets the command, and the same text again for a return", () => {
  for (const [old, now] of calls) {
    const text = (call: string) => `Send it with \`${call}\`:\n${call}\nEnd.`;
    assert.equal(asCommand(text(old)), text(now));
    assert.equal(asCurl(text(now)), text(old));
  }
});

test("The sentences about a call change with it, and only then", () => {
  const sending = `\`${json} --data @-\``;
  for (const [path, old, now] of [
    ["/api/judge", `with the same command and ${sending}`, `with ${sameCall}`],
    [
      "/api/lead",
      `to the same address with a POST, the same header and ${sending}`,
      `with ${sameCall}`,
    ],
    [
      "/api/talk",
      `with a POST to that address, the same header and ${sending}`,
      `with ${sameCall}`,
    ],
  ]) {
    assert.equal(asCommand(old), old);
    assert.equal(asCurl(now), now);
    const [before, after] = [
      `${header} ${at(path)}\n${old}`,
      `${readCall(key, path)}\n${now}`,
    ];
    assert.equal(asCommand(before), after);
    assert.equal(asCurl(after), before);
  }
});

test("What is no call of Ducky stays", () => {
  const [[read], , , [send]] = calls;
  for (const call of [
    read.replace("<address of Ducky>", "http://example.com:4000"),
    read.replace("<address of Ducky>", "https://127.0.0.1:4000"),
    // Something that the command would lose.
    `${read} -o file`,
    `${read}?more=1`,
    `${send} ${at("/api/end")}`,
    `${header} ${at("/api/end")} --data @-`,
    `${header} ${json} ${at("/api/end")}`,
    `${header} ${json}`,
    read.replace("-sS", "-v"),
  ])
    assert.equal(asCommand(call), call);
  // A text of the owner that only looks like a call has another key.
  assert.equal(asCommand(read, ["k"]), read);
});
