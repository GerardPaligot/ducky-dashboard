import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { paseoProviders } from "../../server/fixture.ts";
import { memory } from "../../server/repositories.fixture.ts";
import { usualTools } from "../../server/services.fixture.ts";
import { folder } from "../../testing/folder.ts";

// One checkout with false commands of Paseo and Orca.
export function fixture() {
  const tmp = folder("orca");
  const root = join(tmp, "app");
  memory.init(root, "https://github.com/example/app.git");
  memory.setDefault(root, "main");
  const directory = (name: string) => {
    mkdirSync(join(tmp, name));
    return join(tmp, name);
  };

  const paseo = {
    down: undefined as Error | undefined,
    signedOut: [] as string[],
    broken: [] as string[],
    diagnosed: [] as string[],
    agents: [] as Record<string, unknown>[],
    writes: [] as string[][],
    projects: [{ projectId: "android", name: "App", kind: "git", path: root }],
    async run(args: string[]) {
      if (paseo.down) throw paseo.down;
      if (args[1] === "diagnostic") {
        paseo.diagnosed.push(args[2]);
        if (paseo.broken.includes(args[2])) {
          if (args[2] !== "opencode-local") throw Error("timed out");
          // Paseo can also answer with the reason in place of the tool.
          return {
            provider: args[2],
            diagnostic: "My opencode-local\n  Error: timed out",
          };
        }
      }
      if (args[0] === "provider") return paseoProviders(args, paseo.signedOut);
      if (args[0] === "project") return paseo.projects;
      if (args[0] === "workspace" && args[1] === "ls")
        return [
          { workspaceId: "workspace", name: "Base", project: "App", cwd: root },
        ];
      if (args[0] === "daemon") throw Error();
      if (args[0] === "ls") return paseo.agents;
      paseo.writes.push(args);
      return { agentId: args.at(-2), status: "sent" };
    },
  };

  const row = (path: string, extra: object = {}) => ({
    hostId: "local",
    workspaceKind: "git",
    repoId: "repo-1",
    repo: "app",
    path,
    branch: "refs/heads/topic",
    displayName: "Orca workspace",
    agents: [] as Record<string, unknown>[],
    ...extra,
  });
  const main = row(root, { isMainWorktree: true, displayName: "main" });
  const state = {
    down: undefined as Error | undefined,
    truncated: false,
    rows: [main],
    kinds: new Map<string, string>(),
    writes: [] as string[][],
    renames: [] as string[][],
    outcome: "structured",
    accounts: [] as Record<string, unknown>[],
    active: null as string | null,
    selects: true,
    session: () => "launched",
    // The account each launch or message found active, in order.
    used: [] as (string | null)[],
    during: undefined as (() => void) | undefined,
    creating: undefined as Promise<void> | undefined,
    async run(args: string[]) {
      if (state.down) throw state.down;
      if (args[1] === "installed") return { agents: await usualTools() };
      if (args[0] === "account") {
        if (args[1] === "select" && state.selects) {
          const wanted = args[args.indexOf("--account") + 1];
          state.active = wanted === "system" ? null : wanted;
        }
        return {
          accounts: state.accounts,
          activeAccountId: state.active,
          systemDefaultEmail: "work@example.com",
        };
      }
      if (args[1] === "ps")
        return { truncated: state.truncated, worktrees: state.rows };
      if (args[0] === "agent" && args[1] === "list")
        return {
          truncated: false,
          agents: [...state.kinds].map(([orcaSessionId, kind]) => ({
            orcaSessionId,
            kind,
          })),
        };
      if (args[1] === "models")
        return {
          models: [
            { id: "gpt-test", label: "GPT test", efforts: [{ value: "high" }] },
          ],
        };
      if (args[0] === "chat") {
        state.renames.push(args);
        return { name: "", applied: true };
      }
      state.writes.push(args);
      if (args[1] === "activate") return {};
      state.used.push(state.active);
      if (args[1] === "create") await state.creating;
      await new Promise((resolve) => setTimeout(resolve, 5));
      state.used.push(state.active);
      state.during?.();
      if (args[1] === "send") return { status: "accepted" };
      const branch = args[args.indexOf("--branch") + 1];
      const path = directory("created-" + state.writes.length);
      const created = row(path, { branch: "refs/heads/" + branch });
      state.rows.push(created);
      return {
        // A launch can succeed without the worktree details.
        worktree: args.includes("--agent")
          ? undefined
          : { id: "repo-1::" + path, path, displayName: "Created" },
        launch: {
          worktreeId: "repo-1::" + path,
          outcome:
            state.outcome === "structured"
              ? { kind: "structured", handle: "h", sessionId: state.session() }
              : { kind: "terminal", handle: "h" },
        },
      };
    },
  };
  const orcaAgent = (id: string, extra: object = {}) => {
    state.kinds.set(id, "chat");
    return {
      paneKey: "pane:" + id,
      orcaSessionId: id,
      state: "done",
      agentType: "codex",
      conversationName: "Orca " + id,
      updatedAt: 1_700_000_000_000,
      mainAgent: { state: "done", outcome: "success" },
      activity: { unread: false },
      ...extra,
    };
  };
  const paseoAgent = (id: string, extra: object = {}) => ({
    id,
    name: "Paseo " + id,
    provider: "codex",
    status: "idle",
    workspaceId: "workspace",
    updatedAt: "2026-01-01",
    cwd: root,
    ...extra,
  });
  return {
    tmp,
    root,
    directory,
    row,
    main,
    paseo,
    state,
    orcaAgent,
    paseoAgent,
  };
}

export type Fixture = ReturnType<typeof fixture>;
