import { folder } from "../../testing/folder.ts";
import { type Cases } from "../cases.fixture.ts";
import { createOrca, orcaOn } from "./server.ts";
import { orcaThere } from "./there.fixture.ts";

// It lists only folders that exist.
const root = folder("orca-app");

const worktree = {
  ...{ hostId: "local", workspaceKind: "git", repoId: "app", repo: "app" },
  ...{ path: root, branch: "refs/heads/main", displayName: "main" },
  isMainWorktree: true,
  agents: [
    {
      ...{ paneKey: "pane", orcaSessionId: "one", state: "done" },
      ...{ agentType: "codex", conversationName: "Agent" },
      updatedAt: 1_700_000_000_000,
      mainAgent: { state: "done", outcome: "success" },
      activity: { unread: false },
    },
  ],
};

export const cases: Cases = {
  agents: {
    create: (run) => createOrca(run, folder("orca-data")),
    createOn(there, run) {
      there.folder(root);
      orcaThere(there, undefined, run);
      return orcaOn(there.link, undefined, there.saved.name, {
        folder: folder("no-orca"),
      });
    },
    run: async (args) =>
      args[1] === "installed"
        ? { agents: [{ id: "sample", name: "Sample" }] }
        : args[0] === "agent"
          ? {
              truncated: false,
              agents: [{ orcaSessionId: "one", kind: "chat" }],
            }
          : args[0] === "account"
            ? { accounts: [], activeAccountId: null, systemDefaultEmail: null }
            : args[1] === "ps"
              ? { truncated: false, worktrees: [worktree] }
              : {},
    ...{ root, agentId: "one" },
  },
};
