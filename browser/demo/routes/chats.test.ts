import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chatPrompt, leadJob } from "../../../shared/chat.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { answer } from "../server.ts";
import { toggleOutage } from "./projects.ts";

const post = async (path: string, value: unknown) =>
  (await answer(path, { method: "POST", body: JSON.stringify(value) })).status;
const chats = (value: unknown) => post("/api/page/chat", value);
const overview = async (): Promise<Snapshot> =>
  (await answer("/api/page/overview")).json();
const chatOf = async (projectId: string, botId?: string) =>
  (await overview()).chats!.find(
    (c) => c.projectId === projectId && c.botId === botId,
  );
const newId = () => crypto.randomUUID();
const unlink = (id: string, projectId = "notes") => ({
  ...{ type: "unlink", id, projectId },
});
const link = (agentId: string, more = {}) => ({
  ...{ type: "link", id: newId(), projectId: "notes", agentId },
  ...more,
});

// A new teammate of Notes, whose name no other bot has.
async function teammate(name: string, more: Partial<Bot> = {}) {
  const bot: Bot = {
    id: newId(),
    sourceId: (await overview()).sources!.find((s) => s.name === "Notes")!.id,
    name,
    picture: "duck",
    kind: "assistant",
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
    instructions: "",
    comments: false,
    ...more,
  };
  assert.equal(
    await post("/api/page/change-bots", { type: "save", bots: [bot] }),
    200,
  );
  return bot;
}

test("a conversation without a teammate is replaced only by a page that knows it", async () => {
  const first = link("demo-ideas");
  assert.equal(await chats(first), 200);
  // The same request again does nothing more.
  assert.equal(await chats(first), 200);
  assert.equal(await chats(link("demo-formats")), 409);
  assert.equal((await chatOf("notes"))?.id, first.id);
  const second = link("demo-formats", { replaces: first.id });
  assert.equal(await chats(second), 200);
  const marked = (await overview()).agents.filter((a) => a.chat === "notes");
  assert.deepEqual(
    marked.map((a) => a.id),
    ["demo-formats"],
  );
  // An older page cannot unlink what it does not show.
  assert.equal(await chats(unlink(first.id)), 200);
  assert.equal((await chatOf("notes"))?.id, second.id);
  assert.equal(await chats(unlink(second.id)), 200);
  assert.equal(await chatOf("notes"), undefined);
});

test("only a conversation of the main folder that no project uses can be linked", async () => {
  assert.equal(await chats(link("demo-sync")), 409);
  assert.equal(await chats(link("demo-chat")), 409);
  assert.equal(await chatOf("notes"), undefined);
});

test("a start needs the prompt of its bot, and happens once", async () => {
  const project = (await overview()).projects!.find((p) => p.id === "notes")!;
  const bot = await teammate("Teammate", { createsIssues: true });
  const { id, instructions } = bot;
  const words = { bot: { id, instructions }, instructions: "" };
  const start = {
    ...{ type: "start", id: newId(), projectId: "notes", ...words },
    ...bot.settings,
    prompt: chatPrompt(project, words, false),
  };
  assert.equal(await chats(start), 409);
  const right = { ...start, prompt: chatPrompt(project, words, true) };
  assert.equal(await chats(right), 200);
  assert.equal(await chats(right), 200);
  const { agents } = await overview();
  const [agent, ...more] = agents.filter((a) => a.launchId === start.id);
  assert.equal(more.length, 0);
  assert.equal(agent.chat, "notes");
  assert.equal(agent.workspace?.id, bot.sourceId);
  assert.equal((await chatOf("notes", bot.id))?.agentId, agent.id);
  // A second page that did not know it starts nothing.
  assert.equal(await chats({ ...right, id: newId() }), 409);
  assert.equal(await chats(unlink(start.id)), 200);
});

test("each teammate has one conversation, and a change leaves the others", async () => {
  const [first, second] = [await teammate("First"), await teammate("Second")];
  const ideas = link("demo-ideas", { botId: first.id });
  const formats = link("demo-formats", { botId: second.id });
  assert.equal(await chats(ideas), 200);
  // It is the conversation of the other teammate.
  assert.equal(await chats(link("demo-ideas", { botId: second.id })), 409);
  assert.equal(await chats(formats), 200);
  assert.equal(await chats(link("demo-formats", { botId: first.id })), 409);
  assert.equal(await chats(unlink(formats.id)), 200);
  assert.equal(await chatOf("notes", second.id), undefined);
  assert.equal((await chatOf("notes", first.id))?.id, ideas.id);
  // A deleted teammate keeps its conversation, and cannot get another one.
  await post("/api/page/change-bots", { type: "delete", id: first.id });
  assert.equal((await chatOf("notes", first.id))?.id, ideas.id);
  const next = { botId: first.id, replaces: ideas.id };
  assert.equal(await chats(link("demo-formats", next)), 409);
  assert.equal(await chats(unlink(ideas.id)), 200);
});

test("a conversation without a teammate gets one that has none", async () => {
  const bot = await teammate("Third");
  const plain = link("demo-ideas");
  assert.equal(await chats(plain), 200);
  assert.equal(await chats(link("demo-ideas", { botId: bot.id })), 409);
  const given = link("demo-ideas", { botId: bot.id, replaces: plain.id });
  assert.equal(await chats(given), 200);
  assert.equal(await chatOf("notes"), undefined);
  assert.equal((await chatOf("notes", bot.id))?.agentId, "demo-ideas");
  // Its teammate has one now, so another one cannot take this place.
  const other = link("demo-formats");
  assert.equal(await chats(other), 200);
  const twice = { botId: bot.id, replaces: other.id };
  assert.equal(await chats(link("demo-formats", twice)), 409);
  assert.equal(await chats(unlink(other.id)), 200);
  assert.equal(await chats(unlink(given.id)), 200);
});

test("a conversation takes the name of its teammate on a click, then follows it", async () => {
  const bot = await teammate("Fourth");
  const linked = link("demo-ideas", { botId: bot.id });
  assert.equal(await chats(linked), 200);
  const title = async () =>
    (await overview()).agents.find((a) => a.id === "demo-ideas")!.title;
  const rename = (name: string) =>
    post("/api/page/change-bots", { type: "save", bots: [{ ...bot, name }] });
  assert.equal(await title(), "Ideas for shared notes");
  // It has another name, so a new one of its teammate does not replace it.
  assert.equal(await rename("Fifth"), 200);
  assert.equal(await title(), "Ideas for shared notes");
  const name = { type: "name", id: linked.id, projectId: "notes" };
  assert.equal(await chats({ ...name, projectId: "browser" }), 409);
  assert.equal(await chats(name), 200);
  assert.equal(await title(), "Fifth");
  assert.equal(await rename("Sixth"), 200);
  assert.equal(await title(), "Sixth");
  await post("/api/page/change-bots", { type: "delete", id: bot.id });
  assert.equal(await chats(name), 409);
  assert.equal(await chats(unlink(linked.id)), 200);
  assert.equal(await chats(name), 409);
});

test("a deleted conversation is gone only when its tool answers", async () => {
  assert.equal((await chatOf("recipes"))?.state.kind, "gone");
  toggleOutage();
  assert.equal((await chatOf("recipes"))?.state.kind, "unchecked");
  toggleOutage();
  assert.equal((await chatOf("recipes"))?.state.kind, "gone");
});

test("one teammate leads the work, in a conversation that Ducky started", async () => {
  const project = (await overview()).projects!.find((p) => p.id === "notes")!;
  const start = ({ id, instructions, settings }: Bot) => {
    const words = { bot: { id, instructions }, instructions: "" };
    return {
      ...{ type: "start", id: newId(), projectId: "notes", ...words },
      ...settings,
      prompt: chatPrompt(project, words, false, leadJob),
    };
  };
  const lead = await teammate("Lead", { kind: "chief" });
  const other = await teammate("Other lead", { kind: "chief" });
  assert.equal(await chats(link("demo-ideas", { botId: lead.id })), 409);
  const first = start(lead);
  assert.equal(await chats(first), 200);
  assert.equal(await chats(start(other)), 409);
  assert.equal(await chats(unlink(first.id)), 200);
  const second = start(other);
  assert.equal(await chats(second), 200);
  assert.equal(await chats(unlink(second.id)), 200);
});
