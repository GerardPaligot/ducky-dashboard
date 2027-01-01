import { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { chatPrompt } from "../shared/chat.ts";
import { type Bot } from "../shared/schema/bots.ts";
import { type ChatStart } from "../shared/schema/chats.ts";
import { type DuckyProject } from "../shared/schema/projects.ts";
import { type Snapshot } from "../shared/schema/snapshot.ts";
import { link } from "./prepared.fixture.ts";
import { fixture, serve, type Fixture } from "./worktrees.fixture.ts";

// A project whose workspace is not its main folder, with a bot that talks about it.
export async function world(t: TestContext, f: Fixture = fixture()) {
  const s = await serve(t, f);
  const bot: Bot = {
    ...{ id: crypto.randomUUID(), sourceId: f.root, name: "Teammate" },
    ...{ picture: "duck", kind: "assistant", comments: false },
    settings: { orchestrator: "paseo", account: "codex", provider: "codex" },
    instructions: "Be brief.",
  };
  const saveBot = async (change: Partial<Bot> = {}) => {
    Object.assign(bot, change);
    const { status } = await s.post("bots", { type: "save", bots: [bot] });
    assert.equal(status, 200);
  };
  await saveBot();
  // Another bot, as a start names it.
  const hire = async (more: Partial<Bot> = {}) => {
    const other = { ...bot, id: crypto.randomUUID(), name: "Second", ...more };
    const { status } = await s.post("bots", { type: "save", bots: [other] });
    assert.equal(status, 200);
    return { id: other.id, instructions: other.instructions };
  };
  const read = (): Promise<Snapshot> => s.get("snapshot");
  const project = (await s.project()).projects![0];
  // What the form sends for what it shows.
  const start = (
    more: Partial<ChatStart> = {},
    of: DuckyProject = project,
    createsIssues = false,
  ): ChatStart => {
    const request = {
      ...{ type: "start" as const, id: crypto.randomUUID(), projectId: of.id },
      ...{ orchestrator: "paseo" as const, provider: "codex" as const },
      bot: { id: bot.id, instructions: bot.instructions },
      instructions: "What is next?",
      ...more,
    };
    return { prompt: chatPrompt(of, request, createsIssues), ...request };
  };
  return {
    ...{ ...s, f, bot, saveBot, hire, read, start },
    linked: project,
    send: (body: unknown) => s.post("chats", body),
    link: (agentId: string, more: object = {}) => ({
      ...{ type: "link", id: crypto.randomUUID(), projectId: project.id },
      ...{ agentId, ...more },
    }),
    unlink: (id: string) => ({ type: "unlink", id, projectId: project.id }),
    chat: async (projectId = project.id) =>
      (await read()).chats!.find((c) => c.projectId === projectId),
    async state() {
      return (await this.chat())?.state.kind;
    },
    // The agent of each teammate in this project.
    pairs: async () =>
      (await read())
        .chats!.filter((c) => c.projectId === project.id)
        .map((c) => [c.botId, c.agentId]),
    agent: async (id: string) => (await read()).agents.find((a) => a.id === id),
    // Another project in the same folder.
    other(tasks: DuckyProject["tasks"] = { tracker: "github" }): DuckyProject {
      const [found] = link(f.state.dbPath, [
        {
          ...{ name: "Issues", repository: "example/app", sourceId: f.root },
          ...{ workspaceId: f.root, workspaceName: "Base", tasks },
        },
      ]);
      return found;
    },
  };
}

export type World = Awaited<ReturnType<typeof world>>;

export const inMain = (f: Fixture, id: string, more: object = {}) =>
  f.paseoAgent(id, { workspaceId: "base", cwd: f.root, ...more });

// An agent that the owner started in the main folder.
export function talks(f: Fixture, id: string, more: object = {}) {
  const agent = inMain(f, id, more);
  f.paseo.agents.push(agent);
  return agent;
}
