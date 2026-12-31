import { once } from "node:events";
import { rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { type TestContext } from "node:test";
import { folder } from "../../testing/folder.ts";

type Request = {
  id: string;
  authToken: string;
  method: string;
  params: Record<string, string>;
};

export const chat = {
  ...{ orcaSessionId: "one", paneKey: "chat-tab:chat-leaf", kind: "chat" },
  worktreeId: "app::/srv/app",
};
export const terminal = {
  ...{ orcaSessionId: null, paneKey: "tab:leaf", kind: "terminal" },
  worktreeId: "app::/srv/app",
};

// An invented Orca of this Mac, which is paired with other computers. It answers as the real one
// does: it looks for the workspace, and never says that a chat does not exist.
export async function desktop(t: TestContext) {
  const data = folder("d");
  const endpoint = join(data, "o.sock");
  const key = "sample-key";
  const state = {
    app: { running: true, desktopWindowStatus: "available" } as object,
    pairings: [{ id: "pairing", name: "Garage" }],
    // The agents and the workspaces by pairing.
    agents: { pairing: [chat, terminal] } as Record<string, unknown[]>,
    workspaces: { pairing: ["app::/srv/app"] } as Record<string, string[]>,
    // The list of agents has only a part of them.
    truncated: false,
    // What it says in place of its own answer.
    says: undefined as ((socket: Socket, request: Request) => void) | undefined,
    // The commands that get no answer.
    silent: [] as string[],
    // The other computer never answers.
    hangs: false,
    commands: [] as { args: string[]; environment?: string }[],
    requests: [] as Request[],
    // How often Ducky brought it to the front, and why it could not.
    fronts: 0,
    stuck: false,
  };
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => {});
    let text = "";
    socket.on("data", (part) => {
      text += String(part);
      if (!text.endsWith("\n")) return;
      const request = JSON.parse(text) as Request;
      state.requests.push(request);
      if (state.says) return state.says(socket, request);
      const { executionHostId, worktreeId } = request.params;
      const host = executionHostId.replace(/^runtime:/, "");
      const navigated = !!state.workspaces[host]?.includes(worktreeId);
      reply(socket, request, {
        ok: true,
        result: { reveal: { ...request.params, navigated } },
      });
    });
  });
  const file = join(data, "orca-runtime.json");
  server.listen(endpoint);
  await once(server, "listening");
  writeFileSync(
    file,
    JSON.stringify({
      ...{ authToken: key, runtimeId: "here", pid: 1 },
      transports: [
        { kind: "websocket", endpoint: "ws://127.0.0.1:1" },
        { kind: "unix", endpoint },
      ],
    }),
  );
  const close = () => {
    for (const socket of sockets) socket.destroy();
    server.close();
  };
  t.after(close);
  return {
    ...{ endpoint, file, key, state },
    // It ends, and can leave its file, and the place where nobody listens any more.
    quit(leaves: "all" | "file" | "nothing") {
      close();
      if (leaves === "nothing") rmSync(file);
      if (leaves === "all") writeFileSync(endpoint, "");
    },
    // Its public commands.
    async ask(args: string[], environment?: string): Promise<unknown> {
      state.commands.push({ args, environment });
      if (state.silent.includes(args[0])) throw Error("private");
      if (args[0] === "status") return { app: state.app };
      if (args[0] === "environment") return { environments: state.pairings };
      if (state.hangs) return new Promise(() => {});
      if (args[1] === "list")
        return {
          truncated: state.truncated,
          agents: state.agents[environment!],
        };
      throw Error("Ducky asked for something else: " + args.join(" "));
    },
    place: {
      ...{ folder: data, limit: 200 },
      async toFront() {
        state.fronts++;
        if (state.stuck) throw Error("private");
      },
    },
  };
}

export type FakeDesktop = Awaited<ReturnType<typeof desktop>>;

export const reply = (socket: Socket, { id }: Request, answer: object) =>
  socket.write(
    JSON.stringify({ id, ...answer, _meta: { runtimeId: "here" } }) + "\n",
  );
