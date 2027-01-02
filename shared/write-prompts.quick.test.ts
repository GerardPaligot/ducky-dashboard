import "../testing/setup.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { type PromptsRequest } from "./schema/prompts.ts";
import { type Snapshot } from "./schema/snapshot.ts";
import { type PromptReads, writePrompts } from "./write-prompts.ts";

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const assistant = {
  ...{ id: uuid(1), sourceId: "/app", name: "Bot 1", kind: "assistant" },
  instructions: "Be brief.",
};
const overview = {
  projects: [
    {
      ...{ id: uuid(9), sourceId: "/app", name: "App" },
      ...{
        repository: "example/app",
        tasks: { tracker: "github", id: "example/app" },
      },
    },
  ],
  ...{ agents: [], bots: [assistant] },
  chats: [{ id: uuid(5), projectId: uuid(9), botId: uuid(1) }],
} as unknown as Snapshot;
const never = () => assert.fail("It reads nothing else");
const reads: PromptReads = {
  overview: async () => overview,
  ...{ project: never, task: never, pull: never, base: never, accepted: never },
};
const write = async (asked: PromptsRequest) => {
  const written = await writePrompts(asked, reads);
  if ("problem" in written) assert.fail(written.problem);
  return written;
};

const setup = { orchestrator: "paseo", provider: "codex" } as const;

test("A conversation gets the words of the owner, an idea or a question about a proposal", async () => {
  const request = {
    type: "start",
    ...{ id: uuid(2), projectId: uuid(9), ...setup },
    bot: { id: uuid(1), instructions: "Be brief." },
  } as const;
  const about = { id: uuid(3), text: "Name each test." };
  for (const [words, said] of [
    ["Where are the tests?", /Where are the tests\?/],
    [{ idea: "Cache it" }, /The idea, in the words of the owner:\nCache it/],
    [
      { about: { kind: "teamLesson", value: about }, question: "Why?" },
      /Name each test\.[\s\S]*The question of the owner:\nWhy\?/,
    ],
  ] as const) {
    const { call, prompts } = await write({ kind: "chat", request, words });
    assert.ok(call?.kind === "chat" && call.request.type === "start");
    assert.match(call.request.instructions, said);
    assert.ok(call.request.prompt.includes(call.request.instructions));
    assert.equal(prompts[0].text, call.request.prompt);
  }
  const ask = await write({
    ...{ kind: "chat", words: "And now?" },
    request: { type: "ask", id: uuid(4), projectId: uuid(9), chat: uuid(5) },
  });
  assert.match(ask.prompts[0].text, /take the place of the earlier/);
  assert.match(ask.prompts[0].text, /And now\?$/);
  // The owner gives these to a conversation themselves.
  const rules = await write({
    ...{ kind: "rules", projectId: uuid(9), bot: uuid(1) },
  });
  assert.equal(rules.call, undefined);
  assert.match(rules.prompts[0].text, /Be brief\.$/);
});

test("A run and a publication have their prompt in the request of the click", async () => {
  const run = await write({
    kind: "run",
    request: {
      ...{ type: "start", requestId: uuid(6), ...setup, profile: "auto" },
      ...{ instructions: "Look around.", sourceId: "/app" },
    },
  });
  assert.ok(run.call?.kind === "action");
  assert.match(run.call.request.prompt, /Look around\./);
  const asked: PromptsRequest = {
    kind: "publish",
    request: {
      ...{ requestId: uuid(7), agentId: "a", updatedAt: "1", draft: false },
    },
  };
  assert.ok("problem" in (await writePrompts(asked, reads)));
  overview.agents = [
    {
      id: "a",
      unsent: {
        ...{ repository: "example/app", branch: "ducky/x", base: "main" },
        ...{ files: 1, draft: true },
      },
    },
  ] as unknown as Snapshot["agents"];
  const { call, prompts } = await write(asked);
  assert.ok(call?.kind === "publish");
  assert.equal(call.request.prompt, prompts[0].text);
  assert.match(prompts[0].text, /Send your work to GitHub/);
});
