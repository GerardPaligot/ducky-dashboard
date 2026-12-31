import "../testing/setup.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { folder } from "../testing/folder.ts";
import { computersWith, pretend } from "./computers/pretend.fixture.ts";
import { address, prompts } from "./keys-prompts.fixture.ts";
import { fillLead } from "../shared/chat.ts";
import { talkPrompt } from "../shared/talks.ts";
import { aboutCommand, aboutKeys, newKey, openKeyFiles } from "./keys.ts";
import { type Orchestrator } from "./orchestrators/index.ts";

const ready = async () => {};
const launcher = "/opt/a folder/ducky";

function world(t: TestContext, path: string | undefined = launcher) {
  const there = pretend();
  const computers = computersWith(there);
  t.after(() => computers.close());
  const got: string[] = [];
  const command = { at: async () => path };
  const files = openKeyFiles(
    join(folder("keys"), "ducky.sqlite"),
    computers,
    command,
  );
  const tool = files.guard({
    send: async (_: unknown, prompt: string) => (got.push(prompt), {}),
  } as unknown as Orchestrator);
  return {
    there,
    async give(prompt: string, far: boolean) {
      const agent = { id: far ? there.computer + "_a" : "a" };
      await tool.send(agent as never, prompt, ready);
      return got.at(-1)!;
    },
  };
}

// The path of each call, and whether it sends.
const callsIn = (prompt: string) =>
  [
    ...prompt.matchAll(
      /curl -sS -H "Authorization: Bearer [^"]+"([^`\n]*?) ?http:\/\/127\.0\.0\.1:4000(\/[a-z/-]+)([^`\n]*)/g,
    ),
  ].map(([, before, path, after]) => [
    path,
    (before + after).includes("--data @-"),
  ]);

// The first message of a conversation, whose key is the one of its other messages.
const opening = (key: string) =>
  fillLead(
    talkPrompt(
      { requestId: "id", taskId: "example/app#1" },
      { name: "App", repository: "example/app" },
    ),
    address,
    key,
  );
const all = Object.entries({ ...prompts, opening: [opening] });

test("Every kind of prompt gets the command, here and on another computer", async (t) => {
  const w = world(t);
  for (const far of [false, true])
    for (const [kind, texts] of all)
      for (const fill of texts) {
        const key = newKey();
        const prompt = fill(key);
        const calls = callsIn(prompt);
        assert.ok(calls.length, kind);
        const safe = await w.give(prompt, far);
        assert.doesNotMatch(safe, /curl|Bearer|--data|unix-socket/, kind);
        assert.ok(!safe.includes(key) && !safe.includes(address), kind);
        const found = [
          ...safe.matchAll(
            /"\/opt\/a folder\/ducky" ask (\/\S+)( --send)? --key "([^"]+)"/g,
          ),
        ];
        assert.deepEqual(
          found.map(([, path, send]) => [path, !!send]),
          calls,
          kind,
        );
        for (const [, , , file] of found)
          assert.equal(
            readFileSync(far ? w.there.path(file) : file, "utf8"),
            `Authorization: Bearer ${key}\n`,
          );
        assert.ok(safe.includes(aboutCommand(launcher)), kind);
        assert.equal(safe.includes("Ducky runs on another computer."), far);
      }
});

test("Without the command, the prompt is the one of before", async (t) => {
  const w = world(t, "");
  for (const [kind, texts] of all)
    for (const fill of texts) {
      const prompt = fill(newKey());
      const safe = await w.give(prompt, false);
      const back = safe.replace(/@([^"]+\.header)/g, (_, path) =>
        readFileSync(path, "utf8").trimEnd(),
      );
      assert.equal(back, prompt + aboutKeys, kind);
    }
});

test("A call in another form keeps curl, beside one with the command", async (t) => {
  const w = world(t);
  const [first, second] = [newKey(), newKey()];
  const other = `curl -v -H "Authorization: Bearer ${second}" ${address}/api/end`;
  const text = `${prompts.judge[0](first)}\n${other}`;
  const near = await w.give(text, false);
  assert.match(near, /\ncurl -v -H "@[^"]+\.header" http/);
  assert.ok(near.includes(`"${launcher}" ask /api/judge --key "`));
  assert.ok(near.endsWith(aboutKeys + aboutCommand(launcher)));
});
