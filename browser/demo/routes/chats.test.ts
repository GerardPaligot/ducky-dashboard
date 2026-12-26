import "../../../testing/setup.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chatJob, chatPrompt } from "../../../shared/chat.ts";
import { type Bot } from "../../../shared/schema/bots.ts";
import { type Snapshot } from "../../../shared/schema/snapshot.ts";
import { answer } from "../server.ts";
import { toggleOutage } from "./projects.ts";

const post = async (path: string, value: unknown) =>
  (await answer(path, { method: "POST", body: JSON.stringify(value) })).status;
const chats = (value: unknown) => post("/api/chats", value);
const overview = async (): Promise<Snapshot> =>
  (await answer("/api/snapshot")).json();
const chatOf = async (projectId: string) =>
  (await overview()).chats!.find((c) => c.projectId === projectId);
const newId = () => crypto.randomUUID();
const link = (agentId: string, more = {}) => ({
  ...{ type: "link", id: newId(), projectId: "notes", agentId },
  ...more,
});

test("a project has one conversation, and only a page that knows it replaces it", async () => {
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
  const unlink = (id: string) => ({ type: "unlink", id, projectId: "notes" });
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
  const { projects, sources } = await overview();
  const project = projects!.find((p) => p.id === "notes")!;
  const bot: Bot = {
    id: newId(),
    sourceId: sources!.find((s) => s.name === "Notes")!.id,
    name: "Teammate",
    picture: "duck",
    job: chatJob,
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
    instructions: "",
    comments: false,
    createsIssues: true,
  };
  assert.equal(await post("/api/bots", { type: "save", bots: [bot] }), 200);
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
});

test("a deleted conversation is gone only when its tool answers", async () => {
  assert.equal((await chatOf("recipes"))?.state.kind, "gone");
  toggleOutage();
  assert.equal((await chatOf("recipes"))?.state.kind, "unchecked");
  toggleOutage();
  assert.equal((await chatOf("recipes"))?.state.kind, "gone");
});
