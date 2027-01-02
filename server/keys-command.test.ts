import "../testing/setup.ts";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { folder } from "../testing/folder.ts";
import { computersWith, pretend } from "./computers/pretend.fixture.ts";
import { prompts } from "./keys-prompts.fixture.ts";
import { fillLead } from "../shared/chat.ts";
import { talkPrompt } from "../shared/talks.ts";
import { aboutCommand, newKey, openKeyFiles } from "./keys.ts";
import { type DuckyCommand } from "./command.ts";
import { type Orchestrator } from "./orchestrators/index.ts";
import { NotStarted } from "./refusal.ts";
import { asCurl } from "../before/prompts.ts";

const ready = async () => {};
const launcher = "/opt/a folder/ducky";

function world(t: TestContext, at: DuckyCommand["at"] = async () => launcher) {
  const there = pretend();
  const computers = computersWith(there);
  t.after(() => computers.close());
  const got: string[] = [];
  const files = openKeyFiles(join(folder("keys"), "ducky.sqlite"), computers, {
    at,
  });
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
  [...prompt.matchAll(/"<command of Ducky>" ask (\/\S+)( --send)? --key/g)].map(
    ([, path, send]) => [path, !!send],
  );

// The first message of a conversation, whose key is the one of its other messages.
const opening = (key: string) =>
  fillLead(
    talkPrompt(
      { requestId: "id", taskId: "example/app#1" },
      { name: "App", repository: "example/app" },
    ),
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
        assert.doesNotMatch(safe, /curl|Bearer|<command of/, kind);
        assert.ok(!safe.includes(key), kind);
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

test("A prompt that was approved with `curl` gets the command too", async (t) => {
  const w = world(t);
  const withoutFiles = (text: string) => text.replace(/[\w-]+\.header/g, "");
  for (const [kind, texts] of all)
    for (const fill of texts) {
      const old = (key: string) =>
        asCurl(fill(key)).replaceAll(
          "<address of Ducky>",
          "http://127.0.0.1:1",
        );
      assert.match(old("k"), /curl -sS/, kind);
      assert.equal(
        withoutFiles(await w.give(old(newKey()), false)),
        withoutFiles(await w.give(fill(newKey()), false)),
        kind,
      );
    }
});

test("An agent that cannot use the command gets nothing, and its file goes", async (t) => {
  const why = new NotStarted("Install Node.js.", true);
  const asked: unknown[] = [];
  const w = world(t, async (...args) => {
    asked.push(args);
    throw why;
  });
  for (const far of [false, true])
    await assert.rejects(w.give(prompts.judge[0](newKey()), far), why);
  const [[here, file], [there]] = asked as [string | undefined, string][];
  assert.deepEqual([here, there], [undefined, w.there.computer]);
  assert.ok(!existsSync(file));
  assert.deepEqual(readdirSync(w.there.path(w.there.there.keys)), []);
});
